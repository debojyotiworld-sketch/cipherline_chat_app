# Security Specification & Invariants — Cipherline

## Data Invariants
1. **Zero Plaintext Storage**: Firestore only stores AES-256-GCM ciphertext and 12-byte IVs inside `/channels/{channelId}/messages/{messageId}`. Plaintext message bodies, filenames, MIME types, and voice waveform data are never persisted outside client memory.
2. **PII Isolation**: User email addresses are isolated inside `/users/{userId}/private/account`, readable and writable strictly by `request.auth.uid == userId`. The public directory document `/users/{userId}` holds only `displayName`, `photoURL`, and the ECDH P-256 public key.
3. **Master Gate Membership**: Access to `/channels/{channelId}`, its `/members`, and its `/messages` requires an active membership document at `/channels/{channelId}/members/{request.auth.uid}`.
4. **No Unbounded Arrays**: Membership is modeled as a subcollection (`/channels/{channelId}/members/{memberId}`) and per-user sidebar listing uses `/users/{userId}/channelRefs/{channelId}`.
5. **Strict Key & Timestamp Validation**: Every write passes a standalone `isValid*()` helper enforcing required keys, allowed keys (`hasOnly`), type safety, `.size()` bounds, regex IDs (`^[a-zA-Z0-9_\-]+$`), and `request.time` equality on `createdAt`/`updatedAt`.
6. **Zero-Knowledge Invites**: Invites are stored at `/invites/{inviteId}` where `inviteId` is the SHA-256 digest of a secret kept solely in the URL `#fragment`. Listing invites is strictly denied (`allow list: if false`).

## Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated message write** (`request.auth == null`) to `/channels/ch1/messages/m1`.
2. **Email unverified write** (`email_verified: false`) attempting to create `/channels/ch1`.
3. **Cross-user PII read** (`alice` calling `get` on `/users/bob/private/account`).
4. **Shadow field injection** on `/users/alice` create containing extra `isAdmin: true`.
5. **Sender ID spoofing** (`alice` creating a message with `senderId: "bob"`).
6. **ID poisoning** creating `/channels/` with a 200-char ID or invalid characters (`$bad!`).
7. **Non-member channel eavesdrop** (`eve` calling `list` on `/channels/ch1/messages`).
8. **Invite enumeration** (`eve` calling `list` on `/invites`).
9. **Immutable field tampering** (`alice` updating `createdAt` or `senderId` on an existing message).
10. **Value poisoning** updating message `ciphertext` with a 50KB string (> 16000 cap).
11. **Privilege escalation** (`member` attempting to update their own `/channels/ch1/members/alice` role to `'owner'`).
12. **Client timestamp forgery** creating a message with `createdAt` in the past instead of `request.time`.
