import { createClient } from "npm:@supabase/supabase-js@2.57.4";
import { serveSite } from "./adapter.mjs";
// Injected by the Sites deployment; it does not exist in the source package.
import { storage } from "./_qoder/storage.mjs";
import { handleApp } from "./handler.mjs";

const env = (name: string) => Deno.env.get(name);

Deno.serve(serveSite(
  (context: { request: Request; supabase: unknown }) => handleApp({ ...context, storage, env }),
  { createClient, env },
));
