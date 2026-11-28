import "server-only";
import { createClient, type User } from "@supabase/supabase-js";
import { shopDomain } from "@/lib/shopify/config";
import { customerAuthConfig } from "@/lib/customer-auth-config";

function authClient() {
  const config = customerAuthConfig();
  return config && createClient(config.url, config.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth;
}

function managesShop(user: User | null) {
  return Boolean(user?.email_confirmed_at && user.app_metadata.admin_shop_domain === shopDomain());
}

export async function signInAdminUser(email: string, password: string) {
  const auth = authClient();
  if (!auth) return null;
  const { data, error } = await auth.signInWithPassword({ email, password });
  if (error || !data.session || !managesShop(data.user)) return null;
  return { token: data.session.access_token, maxAge: data.session.expires_in };
}

export async function isAdminUser(token: string) {
  const auth = authClient();
  if (!auth) return false;
  const { data, error } = await auth.getUser(token);
  return !error && managesShop(data.user);
}
