import {
  mysqlTable,
  bigint,
  mysqlEnum,
  text,
  timestamp,
  index,
  foreignKey,
} from 'drizzle-orm/mysql-core';
import { chatbotConversations } from './chatbot-conversations.js';
import { faqs } from './faqs.js';

export const chatbotMessages = mysqlTable(
  'chatbot_messages',
  {
    id: bigint('id', { unsigned: true, mode: 'number' })
      .primaryKey()
      .notNull()
      .autoincrement(),
    conversationId: bigint('conversation_id', { unsigned: true, mode: 'number' }).notNull(),
    sender: mysqlEnum('sender', ['customer', 'bot']).notNull(),
    message: text('message').notNull(),
    faqId: bigint('faq_id', { unsigned: true, mode: 'number' }),
    createdAt: timestamp('created_at', { mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    index('fk_chatbot_messages_faq').on(t.faqId),
    index('idx_chatbot_messages_timeline').on(t.conversationId, t.createdAt),
    foreignKey({
      name: 'fk_chatbot_messages_conversation',
      columns: [t.conversationId],
      foreignColumns: [chatbotConversations.id],
    })
      .onDelete('cascade')
      .onUpdate('no action'),
    foreignKey({
      name: 'fk_chatbot_messages_faq',
      columns: [t.faqId],
      foreignColumns: [faqs.id],
    })
      .onDelete('set null')
      .onUpdate('no action'),
  ]
);
