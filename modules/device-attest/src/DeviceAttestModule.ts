import { NativeModule, requireOptionalNativeModule } from 'expo';

/**
 * A hardware-backed signing key with Android key attestation, for the feedback protocol
 * (src/core/feedback). `attest(challenge)` makes a fresh P-256 key in the keystore (StrongBox when
 * the phone has one, else the TEE) and returns its attestation chain, leaf first, as base64 DER: it
 * names this app and its signing certificate, so the server knows the key belongs to a genuine
 * install. `sign(text)` signs UTF-8 text with that key (SHA256withECDSA, base64 DER).
 */
declare class DeviceAttestModule extends NativeModule {
  attest(challenge: string): Promise<{ chain: string[]; strongBox: boolean }>;
  sign(text: string): Promise<string>;
  hasKey(): boolean;
  reset(): void;
}

/** Android only; null elsewhere (and in builds made before 1.0.38). */
export default requireOptionalNativeModule<DeviceAttestModule>('DeviceAttest');
