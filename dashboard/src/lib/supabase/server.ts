import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Called from a Server Component; ignored when middleware/route handles cookies.
          }
        },
      },
    }
  );
}

export async function getAdminUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const adminEmail = (process.env.ADMIN_EMAIL || "nehalmahamud.dev@gmail.com").toLowerCase();
  if (!user || (user.email || "").toLowerCase() !== adminEmail) {
    return null;
  }
  return user;
}

export async function requireAdminPage() {
  const user = await getAdminUser();
  if (!user) {
    redirect("/login");
  }
  return user;
}
