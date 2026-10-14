# Firebase security tests (emulator only)

These tests never touch the real Firebase project. They use the made-up
project ID `demo-campus-lost-found`, which the Firebase CLI keeps fully local.

Requirements: Node 18+ and Java 21+ (`java -version`).

```
cd firebase-tests
npm install
npm test
```

`npm test` starts the Auth, Firestore and Storage emulators, runs every file in
`tests/`, then shuts the emulators down.

The test marked `KNOWN LIMITATION` is expected to pass: it records that the
rules do not yet require a verified email (the app enforces it on the client).
