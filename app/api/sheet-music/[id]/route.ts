import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/currentUser";
import { prisma } from "@/lib/prisma";
import { del } from "@vercel/blob";

// Define the expected structure of route parameters for sheet music operations
type SheetMusicRouteProps = {
  params: Promise<{
    id: string;
  }>;
};

// GET handler to retrieve details of a specific sheet music entry by ID, including its associated categories
export async function GET(
  _request: Request,
  { params }: SheetMusicRouteProps
) {
  try {
    const { id } = await params;

    // Fetch the sheet music record along with its related categories from the database
    const sheetMusic = await prisma.sheetMusic.findUnique({
      where: {
        id,
      },
      omit: { pdfUrl: true },
      include: {
        categories: {
          include: {
            category: true,
          },
        },
      }
    });

    if (!sheetMusic) {
      return NextResponse.json(
        { error: "Sheet music not found" },
        { status: 404 }
      );
    }

    // The public catalog must not expose full score URLs.
    return NextResponse.json(sheetMusic);

  } catch (error) {
    console.error("Error getting sheet music details: " + error);
    return NextResponse.json(
      { error: "Failed to fetch details" },
      { status: 500 }
    );
  }
}

// Code to update route for editing sheet music
export async function PATCH(
  request: Request,
  { params }: SheetMusicRouteProps
) {
  try {
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    if (user.role.name !== "PUBLISHER" && user.role.name !== "ADMIN") {
      return NextResponse.json(
        { error: "Only publishers can update sheet music" },
        { status: 403 }
      );
    }

    const { id } = await params;
    const body = await request.json();
    const priceCents = Number(body.priceCents);
    if (!Number.isInteger(priceCents) || priceCents <= 0 || priceCents > 2147483647) {
      return NextResponse.json({ error: "Invalid price" }, { status: 400 });
    }
    const existingSheetMusic = await prisma.sheetMusic.findUnique({
      where: {
        id,
      },
      select: {
        id: true,
        artistId: true,
      },
    });

    if (!existingSheetMusic) {
      return NextResponse.json(
        { error: "Sheet music not found" },
        { status: 404 }
      );
    }

    if (
      user.role.name !== "ADMIN" &&
      existingSheetMusic.artistId !== user.id
    ) {
      return NextResponse.json(
        { error: "You do not have permission to update this sheet music" },
        { status: 403 }
      );
    }

    // Validate category IDs if provided in the request body
    const categoryIds = Array.isArray(body.categoryIds)
      ? body.categoryIds.filter((categoryId: unknown) => {
          return typeof categoryId === "string" && categoryId.length > 0;
        })
      : [];

    const updatedSheetMusic = await prisma.$transaction(async (tx) => {
      await tx.sheetMusicCategory.deleteMany({
        where: {
          sheetMusicId: id,
        },
      });

      if (categoryIds.length > 0) {
        await tx.sheetMusicCategory.createMany({
          data: categoryIds.map((categoryId: string) => ({
            sheetMusicId: id,
            categoryId,
          })),
          skipDuplicates: true,
        });
      }

      return tx.sheetMusic.update({
        where: {
          id,
        },
        data: {
          title: body.title,
          description: body.description || null,
          priceCents,
          imageUrl: body.imageUrl || null,

          // Saved new media link from frontend form input
          externalUrl: body.externalUrl || null,

          // Enabled updating newly replaced binary file uploads
          pdfUrl: body.pdfUrl,
          previewLink: body.previewLink || null,
          previewMp3Url: body.previewMp3Url || null,
        },
        include: {
          categories: {
            include: {
              category: true,
            },
          },
        },
      });
    });

    return NextResponse.json(updatedSheetMusic);
  } catch (error) {
    console.error("Update sheet music failed:", error);

    return NextResponse.json(
      { error: "Failed to update sheet music" },
      { status: 500 }
    );
  }
}

// DELETE handler to remove a specific sheet music entry by ID, restricted to admins and the original publisher, and also deletes associated files from blob storage
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();

    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    if (user.roleId !== "role_admin") {
      return NextResponse.json(
        { error: "Forbidden: Admins only"},
        { status: 403 }
      );
    }

    const { id } = await params;

    const sheetMusic = await prisma.sheetMusic.findUnique({
      where: { id },
      select: {
        id: true,
        imageUrl: true,
        pdfUrl: true,
        previewMp3Url: true,
      },
    });

    if (!sheetMusic) {
      return NextResponse.json(
        { error: "Sheet music not found" },
        { status: 404 }
      );
    }

    const urlsToDelete: string[] = [];
    if (sheetMusic.imageUrl) urlsToDelete.push(sheetMusic.imageUrl);
    if (sheetMusic.pdfUrl) urlsToDelete.push(sheetMusic.pdfUrl);
    if (sheetMusic.previewMp3Url) urlsToDelete.push(sheetMusic.previewMp3Url);

    if (urlsToDelete.length > 0) {
      try {
        const privateUrls = urlsToDelete.filter((url) => {
          try { return new URL(url).hostname.endsWith(".private.blob.vercel-storage.com"); }
          catch { return false; }
        });
        const publicUrls = urlsToDelete.filter((url) => !privateUrls.includes(url));
        if (publicUrls.length) await del(publicUrls, { token: process.env.BLOB_READ_WRITE_TOKEN });
        if (privateUrls.length) await del(privateUrls, {
          token: process.env.BLOB_PRIVATE_READ_WRITE_TOKEN || process.env.BLOB_READ_WRITE_TOKEN,
        });
        console.log("Successfully wiped assets from blob storage");
      } catch (blobError) {
        console.error("Failed to delete assets from blob storage:", blobError);
      }
    }

    const deletedSong = await prisma.$transaction(async (tx) => {
      await tx.sheetMusicCategory.deleteMany({
        where: {
          sheetMusicId: id,
        },
      });

      await tx.reviews.deleteMany({
        where: {
          sheetMusicId: id,
        },
      });

      return tx.sheetMusic.delete({
        where: {
          id,
        },
      });
    });

    return NextResponse.json({
      message: "Song and associated files successfully deleted",
      deletedSong
    });

  } catch (error) {
    console.error(`Failed to delete song: ${error}`);

    return NextResponse.json(
      { error: "Failed to delete song." },
      { status: 500 }
    );
  }
}