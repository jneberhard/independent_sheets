import { prisma } from "@/lib/prisma";
import { Prisma, RoleName } from "@prisma/client";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const { email, name } = body;
    const { data: session } = await auth.getSession();
    if (!session?.user?.id || !session.user.email || session.user.email !== email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // We check first so we can give a friendly message instead of letting the
    // database throw a harder-to-read error later.
    const existingUser = await prisma.user.findUnique({
      where: {
        email,
      },
    });

    if (existingUser) {
      return NextResponse.json(
        { error: "User already exists" },
        { status: 400 }
      );
    }

    // The app now uses the USER role as the default entry point for normal signups.
    const userRole = await prisma.role.findUnique({
      where: {
        name: RoleName.USER,
      },
    });

    if (!userRole) {
      return NextResponse.json(
        { error: "No default user role found (USER)" },
        { status: 500 }
      );
    }

    let user;
    try {
      user = await prisma.user.create({
        data: {
          id: session.user.id,
          email,
          name,
          roleId: userRole.id,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        return NextResponse.json(
          { error: "User already exists" },
          { status: 400 }
        );
      }
      throw error;
    }

    return NextResponse.json({ id: user.id });
  } catch (error) {
    console.error(error);

    return NextResponse.json(
      { error: "Failed to create user" },
      { status: 500 }
    );
  }
}
