import { NextResponse } from "next/server";
import { getPages, getProjects } from "@/lib/notion";

export async function GET() {
  const [pages, projects] = await Promise.all([
    getPages(),
    getProjects(),
  ]);

  const routes = [
    "/",
    "/projects",
    ...pages.map((page) => `/${page.slug}`),
    ...projects.map((project) => `/projects/${project.slug}`),
  ];

  return NextResponse.json(routes);
}
