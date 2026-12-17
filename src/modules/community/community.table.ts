import {pgTable,uuid,text,timestamp,index,boolean} from 'drizzle-orm/pg-core';
import {users} from '../auth/auth.tables.js';
import {segments} from '../roads/roads.table.js';
const id=()=>uuid().primaryKey().defaultRandom();
const owner=()=>uuid().notNull().references(()=>users.id);
const when=()=>timestamp({withTimezone:true}).notNull().defaultNow();
export const reports=pgTable('road_reports',{
 id:id(),authorId:owner(),segmentId:uuid().notNull().references(()=>segments.id,{onDelete:'restrict'}),observed:text().notNull(),condition:text().notNull(),note:text().notNull(),status:text().notNull().default('pending'),reason:text(),createdAt:when(),updatedAt:when()
},t=>[index('reports_segment').on(t.segmentId,t.status,t.observed),index('reports_queue').on(t.status,t.createdAt),index('reports_owner').on(t.authorId,t.createdAt)]);
export const notices=pgTable('rider_notifications',{
 id:id(),userId:owner(),kind:text().notNull(),subjectId:uuid().notNull(),status:text().notNull(),seen:boolean().notNull().default(false),createdAt:when()
},t=>[index('notices_user').on(t.userId,t.createdAt)]);
