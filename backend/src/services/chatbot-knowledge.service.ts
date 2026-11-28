import { database } from '../config/database.js';
import { createChatbotKnowledgeRepository } from '../repositories/chatbot-knowledge.repository.js';
import type { ChatOrder, ChatPromo } from '../types/chatbot-knowledge.js';

const repository = createChatbotKnowledgeRepository(database);

export const countChatOrders = repository.countChatOrders;
export const listChatOrders = repository.listChatOrders;

// Operasi baca tanpa transaksi; service hanya memegang kontrak publik.
export function listChatPromos(): Promise<ChatPromo[]> {
  return repository.listChatPromos();
}

export async function findChatOrder(
  customerId: number,
  reference?: string,
): Promise<ChatOrder | null> {
  const [order] = await listChatOrders(customerId, 1, 0, reference);
  return order ?? null;
}
