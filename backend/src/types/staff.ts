export type StaffStatus =
  | 'Tersedia'
  | 'Bertugas'
  | 'Masa Training'
  | 'Nonaktif';

// Nilai kolom cleaners.status di database; status API dibuat service.
export type StaffDatabaseStatus = 'available' | 'busy' | 'offline';

export interface StaffInput {
  name: string;
  phone: string;
  area: string;
  status: StaffStatus;
  photoUrl?: string | null;
  skills?: string[];
  trainerId?: number | null;
}

export interface Staff {
  id: string;
  name: string;
  phone: string;
  area: string;
  photoUrl: string | null;
  trainerId: string | null;
  trainerName: string | null;
  mentorMaterials: string[];
  skills: string[];
  status: StaffStatus;
  completedBookings: number;
  hasUpcomingShift: boolean;
}

// Record internal repository: kolom mentah, skills masih JSON, status database.
export interface StaffRecord {
  id: number;
  name: string;
  phone: string;
  area: string;
  photoUrl: string | null;
  trainerId: number | null;
  trainerName: string | null;
  trainerSkills: string | null;
  skills: string | null;
  databaseStatus: StaffDatabaseStatus;
  active: boolean;
  completedBookings: number;
  hasUpcomingShift: number;
}

// Field lengkap untuk INSERT; service sudah memetakan status API dan JSON skills.
export interface StaffInsertFields {
  name: string;
  phone: string;
  area: string;
  photoUrl: string | null;
  trainerId: number | null;
  skills: string | null;
  status: StaffDatabaseStatus;
  isActive: boolean;
}

// Field opsional untuk UPDATE; key yang tidak ada tidak mengubah kolom.
export interface StaffWriteFields {
  name?: string;
  phone?: string;
  area?: string;
  photoUrl?: string | null;
  trainerId?: number | null;
  skills?: string | null;
  status?: StaffDatabaseStatus;
  isActive?: boolean;
}
