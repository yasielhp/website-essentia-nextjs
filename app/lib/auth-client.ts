/**
 * The way the SERVER reaches Supabase Auth's user-facing methods
 * (`signInWithPassword`, `verifyOtp`, `refreshSession`, `getUser(jwt)`...): a
 * new stateless client on every call, defined with the other wrappers in
 * `insforge-public.ts`.
 *
 * It has a module of its own so the server's auth code does not import the
 * browser-facing wrapper by name: `public-definer-functions.test.ts` treats
 * every module that imports `@/lib/insforge-public` as the browser's side, and
 * would then follow the sign-in code into the service-key client. The tests of
 * that code replace THIS module.
 */
export { createAuthClient } from "@/lib/insforge-public";
