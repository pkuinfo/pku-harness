# Feedback

Users send feedback by asking the agent ("给开发者反馈一下…"). The `feedback` plugin
(`plugins/plugins/feedback`) writes it up, shows it, and calls `ctx.services.feedback.send`; the host
(`src/core/feedback/client.ts`) signs it and posts it to `https://pkuharness.com/api/feedback`. The
server side is `src/lib/feedback/` in `pkuinfo/pkuharness-website`; data stays on that server.

## Only the real app can send

The source is open, so a secret in the APK would prove nothing. Instead the app uses **Android key
attestation** (`modules/device-attest`):

1. `POST /api/feedback/challenge {purpose:"register"}` → a single-use challenge (HMAC-signed, 5 min).
2. The app makes a P-256 key in the Android keystore (StrongBox if present, else the TEE) with that
   challenge. The keystore returns a certificate chain up to Google's attestation root whose leaf
   names the app's package and the SHA-256 of its signing certificate.
3. `POST /api/feedback/register {challenge, chain}`. The server checks: the chain verifies up to a
   Google root (matched by public key; revoked serials from Google's status list refused), the key is
   hardware-backed, boot is verified, the challenge matches, the package is `org.pkuinfo.harness` and
   the signing digest is our release certificate. The key's `sha256(SPKI)` becomes the device id.
4. Each feedback: a fresh `submit` challenge, then
   `POST /api/feedback {deviceId, challenge, payload, sig}` where `payload` is the JSON string and
   `sig` = ECDSA-SHA256 over `"pkuharness-feedback-v1\n" + challenge + "\n" + payload` by the
   device key. If the server answers `unknown-device` or `bad-signature`, the app registers again once.

A rebuilt or modified APK has a different signing certificate; a script has no attested key; an
emulator's key is software-only. All are refused. (A rooted phone with a leaked keybox is the known
gap; the ban list covers abuse from one.)

## Limits

Per device 3 per 10 minutes and 10 a day (also counted from stored history, so restarts don't reset
it); 30 a day per network; 2,000 a day in total; 5 device registrations a day per network; 30
challenges per 10 minutes per network. Messages are 2–4,000 characters with a strict field list;
a repeat of the same text from a device within a day is refused; `banned.txt` on the server lists
device ids that are refused.

## What is sent

Category, the message, an optional contact the user gave, app version / runtime / update id, phone
model and Android version, and the app language. No student ID, name or campus data. The server
stores a salted hash of the network address, never the address itself.
