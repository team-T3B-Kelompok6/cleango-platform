// Shim legacy: seluruh query, tipe, dan keputusan bisnis berada di
// types/customer.ts, repositories/customer.repository.ts, dan
// services/customer.service.ts. Export dan tanda tangan lama tetap sama.
export type { Customer } from '../../types/customer.js';
export {
  deleteCustomerById,
  findCustomer,
  listCustomers,
  updateCustomerById,
} from '../../services/customer.service.js';
