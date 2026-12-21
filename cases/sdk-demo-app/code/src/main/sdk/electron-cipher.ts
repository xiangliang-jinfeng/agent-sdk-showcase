import { safeStorage } from 'electron';
import type { SecretCipher } from './credential-store';

export const electronCipher: SecretCipher = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (plain) => safeStorage.encryptString(plain),
  decrypt: (ciphertext) => safeStorage.decryptString(ciphertext),
};