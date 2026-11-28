import {
  mysqlTable,
  bigint,
  char,
  varchar,
  timestamp,
  datetime,
  index,
  uniqueIndex,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { users } from './users.js';

export const chatbotConversations = mysqlTable(
  'chatbot_conversations',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    customerId: bigint('customer_id', { unsigned: true, mode: 'number' }),
    sessionToken: char('session_token', { length: 36 }).notNull(),
    topic: varchar('topic', { length: 100 }),
    startedAt: timestamp('started_at', { mode: 'date' }).notNull().defaultNow(),
    endedAt: datetime('ended_at', { mode: 'date' }),
  },
  (t) => [
    index('idx_chatbot_conversations_customer').on(t.customerId, t.startedAt),
    uniqueIndex('uq_chatbot_conversations_session').on(t.sessionToken),
    foreignKey({
      name: 'fk_chatbot_conversations_customer',
      columns: [t.customerId],
      foreignColumns: [users.id],
    })
      .onDelete('set null')
      .onUpdate('no action'),
  ]
);
