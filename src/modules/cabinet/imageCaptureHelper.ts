/**
 * Simple, non-AI image reader for medicine package reference photos.
 * Strictly stores a visual reference ONLY — never runs OCR or auto-fills fields.
 */

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export type PhotoUploadErrorCode = 'INVALID_IMAGE_TYPE' | 'IMAGE_TOO_LARGE' | 'IMAGE_READ_FAILED';

export class PhotoUploadError extends Error {
  readonly code: PhotoUploadErrorCode;

  constructor(code: PhotoUploadErrorCode) {
    super(code);
    this.code = code;
  }
}

export function validateImageFile(file: File): void {
  if (!ALLOWED_IMAGE_TYPES.has(file.type.toLowerCase())) {
    throw new PhotoUploadError('INVALID_IMAGE_TYPE');
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new PhotoUploadError('IMAGE_TOO_LARGE');
  }
}

export function readImageAsDataUrl(file: File): Promise<string> {
  validateImageFile(file);

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new PhotoUploadError('IMAGE_READ_FAILED'));
      }
    };
    reader.onerror = () => reject(new PhotoUploadError('IMAGE_READ_FAILED'));
    reader.readAsDataURL(file);
  });
}
