// Shim legacy: tanda tangan lama dipertahankan, implementasi di layer types/repository/service.
export {
  markAdminNotificationsRead,
  listAdminReadReceipts,
} from '../../services/admin-notification.service.js';
