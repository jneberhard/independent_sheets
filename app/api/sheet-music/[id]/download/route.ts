import { get } from "@vercel/blob";
import { NextResponse } from "next/server";

import { getCurrentUser } from "@/lib/currentUser";
import { prisma } from "@/lib/prisma";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

// GET handler to allow users to download a sheet music PDF if they are the artist or have purchased it, with support for private blob storage URLs
export async function GET(_: Request, { params }: RouteContext) {
  try {
    const { id } = await params;
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // We load the current user's purchase history here so the download check
    // can stay simple: owner or buyer gets access, everyone else gets blocked.
    const sheetMusic = await prisma.sheetMusic.findUnique({
      where: { id },
      include: {
        purchases: {
          where: {
            buyerId: user.id,
          },
          select: {
            id: true,
          },
        },
      },
    });

    if (!sheetMusic) {
      return NextResponse.json({ error: "Sheet music not found" }, { status: 404 });
    }

    const canDownload =
      sheetMusic.artistId === user.id || sheetMusic.purchases.length > 0;

    if (!canDownload) {
      return NextResponse.json(
        { error: "You need to purchase this sheet music first" },
        { status: 403 }
      );
    }

    const url = new URL(sheetMusic.pdfUrl);
    if (url.protocol !== "https:") {
      return NextResponse.json({ error: "Invalid download location" }, { status: 400 });
    }

    // Legacy public storage remains supported until a private-store migration.
    // Private blobs must stream through this authenticated route.
    if (url.hostname.endsWith(".private.blob.vercel-storage.com")) {
      const blob = await get(url.href, {
        access: "private",
        ...(process.env.BLOB_PRIVATE_READ_WRITE_TOKEN ? { token: process.env.BLOB_PRIVATE_READ_WRITE_TOKEN } : {}),
      });
      if (!blob || blob.statusCode !== 200) {
        return NextResponse.json({ error: "Download file not found" }, { status: 404 });
      }
      return new Response(blob.stream, {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": "attachment; filename=sheet-music.pdf",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const response = NextResponse.redirect(url);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    console.error("Download failed:", error);

    return NextResponse.json(
      { error: "Download failed" },
      { status: 500 }
    );
  }
}
