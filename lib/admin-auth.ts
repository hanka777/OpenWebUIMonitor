import type { NextRequest } from "next/server";

export function isAdminRequest(request: NextRequest) {
  const expectedToken = process.env.ACCESS_TOKEN;
  const providedToken = request.cookies.get("access_token")?.value;

  return Boolean(expectedToken && providedToken === expectedToken);
}
