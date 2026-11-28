export interface BookingReviewPhoto {
  id: string;
  url: string;
  sortOrder: number;
}

export interface BookingReview {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  updatedAt: string;
  editable: boolean;
  photos: BookingReviewPhoto[];
}

export interface ReviewInput {
  rating: number;
  comment: string | null;
}

export type ReviewFailure = 'NOT_FOUND' | 'NOT_COMPLETED' | 'DUPLICATE' | 'WINDOW_CLOSED';

export type ReviewCreateResult =
  | { ok: true; id: number }
  | { ok: false; reason: ReviewFailure };

export type ReviewUpdateResult =
  | { ok: true }
  | { ok: false; reason: ReviewFailure | 'MISSING' };

export type ReviewPhotoFailure = ReviewFailure | 'MISSING' | 'LIMIT_REACHED' | 'PHOTO_MISSING';

export type ReviewPhotoAddResult =
  | { ok: true; photo: BookingReviewPhoto }
  | { ok: false; reason: ReviewPhotoFailure };

export type ReviewPhotoDeleteResult =
  | { ok: true; url: string }
  | { ok: false; reason: ReviewPhotoFailure };
