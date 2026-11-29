// Prints a strong random token for config.json ("token").
// 32 random bytes, base64url-encoded: 43 characters, 256 bits of entropy.
import { randomBytes } from "node:crypto";

console.log(randomBytes(32).toString("base64url"));
