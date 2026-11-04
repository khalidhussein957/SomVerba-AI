# SomVerba for Word manifest

The task pane lives in the existing Next.js website at `/en/word/taskpane`; this folder contains its sideload manifest, not a separate server or backend.

From the repository root, regenerate the local manifest with:

```powershell
node scripts/word-addin-manifest.mjs https://localhost:3000
node --test scripts/word-addin-manifest.test.mjs
```

See [WORD-ADDIN.md](../../WORD-ADDIN.md) for HTTPS setup, connection, sideloading and the remaining real-Word acceptance checks. This development manifest is not a Marketplace release.
