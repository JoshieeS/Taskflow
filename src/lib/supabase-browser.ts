import { createBrowserClient as createSSRBrowserClient } from "@supabase/ssr";
import type { Database } from '@/types/database.types'

let browserClient: ReturnType<typeof createSSRBrowserClient<Database>> | null = null

export function createBrowserClient() {
  if (browserClient) return browserClient

  browserClient = createSSRBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, 
  )

  return browserClient
}