import { NextResponse } from "next/server";
import { getProjects } from "@/lib/notion";

export async function GET() {
  const projects = await getProjects();

  const routes = [
    "/",
    "/projects",
    ...projects.map((project) => `/projects/${project.slug}`),
  ];

  return NextResponse.json(routes);
}
