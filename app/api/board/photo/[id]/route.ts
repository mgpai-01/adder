import { NextResponse } from "next/server";
import { employees as seedEmployees } from "@/lib/data";
import { getSupabaseServerClient } from "@/lib/supabase";

export const dynamic = "force-dynamic";

// One repairer's face for the live board. The board's data feed leaves photos
// out (they're stored as base64 and would make every 60-second refresh huge),
// so the board points each avatar here instead, and the browser caches it.
// Only the picture is returned — nothing else about the person.
const nameKey = (name: string) => name.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();

function seedPhoto(id: string, name?: string | null): string | undefined {
  const byId = seedEmployees.find((employee) => employee.id === id)?.photoDataUrl;
  if (byId) return byId;
  if (!name) return undefined;
  return seedEmployees.find((employee) => nameKey(employee.name) === nameKey(name))?.photoDataUrl;
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let photo: string | undefined;
  let name: string | null = null;

  const supabase = getSupabaseServerClient();
  if (supabase) {
    const { data } = await supabase
      .from("cloud_employees")
      .select("photo:data->>photoDataUrl, name:data->>name, deleted:data->>deletedByAdmin")
      .eq("id", id)
      .maybeSingle();
    const row = data as { photo: string | null; name: string | null; deleted: string | null } | null;
    if (row?.deleted === "true") return new NextResponse(null, { status: 404 });
    photo = row?.photo || undefined;
    name = row?.name ?? null;
  }
  photo = photo || seedPhoto(id, name);
  if (!photo) return new NextResponse(null, { status: 404 });

  const cache = "public, max-age=300, stale-while-revalidate=86400";
  const match = /^data:([^;,]+)(;base64)?,([\s\S]*)$/.exec(photo);
  if (match) {
    const [, type, base64, body] = match;
    if (!type.startsWith("image/")) return new NextResponse(null, { status: 404 });
    const bytes = base64 ? Buffer.from(body, "base64") : Buffer.from(decodeURIComponent(body));
    return new NextResponse(new Uint8Array(bytes), { headers: { "Content-Type": type, "Cache-Control": cache } });
  }
  if (photo.startsWith("/") && !photo.startsWith("//")) {
    return NextResponse.redirect(new URL(photo, request.url), { status: 307, headers: { "Cache-Control": cache } });
  }
  return new NextResponse(null, { status: 404 });
}
