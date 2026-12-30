import { put } from "@vercel/blob";
import { PDFDocument } from "pdf-lib";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/currentUser";
import { randomUUID } from "node:crypto";

// POST handler to upload a file to Vercel Blob Storage, with special handling
// for sheet music PDFs to automatically generate a 2-page sample preview.
export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    if (user.role.name !== "PUBLISHER" && user.role.name !== "ADMIN") {
      return NextResponse.json({ error: "Publishers only" }, { status: 403 });
    }
    const maxBytes = 4 * 1024 * 1024; // Vercel function request limit
    const contentLength = Number(request.headers.get("content-length") ?? 0);
    if (contentLength > maxBytes + 16384) {
      return NextResponse.json({ error: "File is too large" }, { status: 413 });
    }
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "No file uploaded" },
        { status: 400 }
      );
    }

    const folder = formData.get("folder");
    const allowedTypes = {
      "sheet-music": { "application/pdf": "pdf" },
      "images": { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" },
      "previews": { "audio/mpeg": "mp3", "audio/mp3": "mp3" },
    } as const;
    if (typeof folder !== "string" || !Object.hasOwn(allowedTypes, folder) ||
        file.size === 0 || file.size > maxBytes) {
      return NextResponse.json({ error: "Invalid upload folder or file size" }, { status: 400 });
    }
    const types = allowedTypes[folder as keyof typeof allowedTypes] as Record<string, string>;
    const extension = Object.hasOwn(types, file.type) ? types[file.type] : undefined;
    if (!extension) {
      return NextResponse.json({ error: "Unsupported file type" }, { status: 415 });
    }
    const filename = `${randomUUID()}.${extension}`;
    const pathname = `${folder}/${filename}`;

    // The folder keeps uploads organized, and we can tighten access rules later
    // if we split private PDF files from public preview assets.
    const access = "public";

    const token = process.env.BLOB_READ_WRITE_TOKEN;

    if (!token) {
      console.error(
        "BLOB_READ_WRITE_TOKEN is missing or unreadable by Next.js."
      );
      return NextResponse.json(
        { error: "Server missing storage credentials configurations" },
        { status: 500 }
      );
    }

    // For sheet music PDFs, we generate a 2-page preview sample so customers
    // can see the opening pages without exposing the whole file.
    if (folder === "sheet-music" && file.type === "application/pdf") {
      const arrayBuffer = await file.arrayBuffer();
      
      try {
        const originalDoc = await PDFDocument.load(arrayBuffer);
        const sampleDoc = await PDFDocument.create();

        const pageCount = originalDoc.getPageCount();
        const pagesToExtract = Math.min(pageCount, 2);
        const copiedPages = await sampleDoc.copyPages(
          originalDoc,
          Array.from({ length: pagesToExtract }, (_, index) => index)
        );

        copiedPages.forEach((page) => sampleDoc.addPage(page));

        const samplePdfBytes = await sampleDoc.save();
        const samplePathname = `sheet-music/previews/sample-${filename}`;
        const sampleBuffer = Buffer.from(samplePdfBytes);

        const [mainBlob, sampleBlob] = await Promise.all([
          put(pathname, file, process.env.BLOB_PRIVATE_READ_WRITE_TOKEN
            ? { access: "private", token: process.env.BLOB_PRIVATE_READ_WRITE_TOKEN }
            : { access, token }),
          put(samplePathname, sampleBuffer, {
            access,
            token,
            contentType: "application/pdf",
          }),
        ]);

        return NextResponse.json({
          success: true,
          url: mainBlob.url,
          pathname: mainBlob.pathname,
          previewUrl: sampleBlob.url,
        });

      } catch (pdfError: unknown) {
        console.error("PDF processing failed:", pdfError);

        // Check if the error is specifically due to encryption/restrictions
        if (pdfError instanceof Error && pdfError.message.includes("encrypted")) {
          return NextResponse.json(
            { 
              error: "This PDF is encrypted or has copy/print restrictions enabled. Please remove these restrictions so a 2-page sample preview can be generated."
            },
            { status: 400 }
          );
        }

        // Generic fallback if PDF reading fails for another reason (e.g., file corruption)
        return NextResponse.json(
          { error: "Could not read the PDF file. The file may be corrupted." },
          { status: 400 }
        );
      }
    }

    const blob = await put(pathname, file, {
      access,
      token,
    });

    return NextResponse.json({
      success: true,
      url: blob.url,
      pathname: blob.pathname,
    });
  } catch (error) {
    console.error("Upload failed internally:", error);

    return NextResponse.json(
      { error: "Upload failed" },
      { status: 500 }
    );
  }
}