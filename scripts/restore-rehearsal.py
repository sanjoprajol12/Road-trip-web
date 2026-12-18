"""Run from backend after npm run build. Uses only a disposable Unix-socket cluster."""
import os
from pathlib import Path
import subprocess
import tempfile
from urllib.parse import quote

bin_dir = Path(os.getenv("PG_BINDIR", "/usr/lib/postgresql/18/bin"))
if not Path("dist/database/migrate.js").is_file():
    raise SystemExit("Run npm run build in backend first.")

with tempfile.TemporaryDirectory(prefix="mrn-restore-", dir="/tmp") as work:
    env = {k: v for k, v in os.environ.items() if not k.startswith("PG")}
    env.update(PGHOST=work, PGPORT="5432", PGUSER="postgres")
    cluster = work + "/data"

    def run(name, *args):
        program = name if name == "node" else bin_dir / name
        return subprocess.run([program, *args], env=env, check=True,
                              capture_output=True, text=True).stdout.strip()

    def sql(db, statement, user="postgres"):
        return run("psql", "-XAt", "-v", "ON_ERROR_STOP=1", "-U", user,
                   "-d", db, "-c", statement)

    try:
        run("initdb", "-D", cluster, "-U", "postgres", "--auth-local=trust",
            "--auth-host=reject", "--encoding=UTF8", "--locale=C")
        run("pg_ctl", "-D", cluster, "-l", work + "/postgres.log", "-o",
            f"-k {work} -c listen_addresses='' -c unix_socket_permissions=0700", "-w", "start")
        try:
            sql("postgres", "CREATE ROLE mrn_owner LOGIN; CREATE ROLE mrn_app LOGIN")
            for db in ["source", "recovered"]:
                run("createdb", "-O", "mrn_owner", db)
            env["MIGRATION_DATABASE_URL"] = (
                "postgresql://mrn_owner@localhost/source?host=" + quote(work, safe="")
            )
            run("node", "dist/database/migrate.js")
            sql("source", """INSERT INTO routes (name,slug,difficulty,interests,seasons)
                VALUES ('Recovery test','restore-test','easy',ARRAY['nature'],ARRAY['winter'])""", "mrn_app")
            run("pg_dump", "-Fc", "-f", work + "/test.dump", "source")
            run("pg_restore", "--exit-on-error", "--single-transaction", "-d", "recovered",
                work + "/test.dump")
            for query in ["SELECT count(*) FROM drizzle.__drizzle_migrations",
                          "SELECT count(*) FROM pg_tables WHERE schemaname IN ('public','pgboss')",
                          "SELECT count(*) FROM roles"]:
                original = sql("source", query)
                if int(original) < 1 or original != sql("recovered", query):
                    raise RuntimeError("Restore mismatch: " + query)
                print(original, query)
            result = sql("recovered", """SELECT slug FROM routes WHERE interests[1]='nature'
                         AND seasons[1]='winter' AND NOT restricted""", "mrn_app")
            if result != "restore-test" or sql("recovered",
                    "SELECT has_schema_privilege('mrn_app','public','CREATE')") != "f":
                raise RuntimeError("Data or application permissions changed")
            print("PASS: synthetic route, app permissions and schema counts restored")
        finally:
            run("pg_ctl", "-D", cluster, "-m", "fast", "-w", "stop")
    except subprocess.CalledProcessError as err:
        raise SystemExit(err.stderr or str(err)) from err
