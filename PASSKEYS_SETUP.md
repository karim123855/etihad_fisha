# Passkeys

Passkey sign-in requires the Supabase database migration and Edge Function in addition to the static site.
Pushing the static site alone does not deploy the Supabase changes.

1. Link the Supabase project:

   ```sh
   supabase link --project-ref ynsepojjkhlgabbtmdce
   ```

2. Apply the migration and deploy the function:

   ```sh
   supabase db push
   supabase functions deploy passkeys
   ```

3. Publish the site over HTTPS. On a signed-in account, open the account page and choose **إضافة مفتاح مرور**. After registering a passkey, **الدخول بالبصمة** uses the device authenticator to sign in.

The function uses Supabase's injected `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Passkey challenges and credentials are only accessible to the Edge Function; browser clients have no direct table access.
The WebAuthn origin is restricted to this project's GitHub Pages domain and localhost development. Update the origin allowlist in the Edge Function if the site moves to a custom domain.
