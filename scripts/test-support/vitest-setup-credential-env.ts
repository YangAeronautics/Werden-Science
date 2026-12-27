import { stripCredentialEnv } from './credential-env.ts'

// Runs in every vitest worker before each spec file is imported, so both the
// code under test and any child process it spawns start without the host's
// model / service credentials.
stripCredentialEnv(process.env)
