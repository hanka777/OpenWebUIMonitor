import { NextRequest, NextResponse } from "next/server";
import {
  ensureTablesExist,
  getCurrencySettings,
  setActiveCurrency,
} from "@/lib/db";
import { isAdminRequest } from "@/lib/admin-auth";

export async function PATCH(request: NextRequest) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "未授权" }, { status: 401 });
  }

  try {
    let data: unknown;
    try {
      data = await request.json();
    } catch {
      return NextResponse.json({ error: "货币代码无效" }, { status: 400 });
    }

    const body =
      data && typeof data === "object" && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : {};
    const code =
      typeof body.currencyCode === "string"
        ? body.currencyCode.trim().toUpperCase()
        : "";

    if (!/^[A-Z][A-Z0-9]{2,9}$/.test(code)) {
      return NextResponse.json({ error: "货币代码无效" }, { status: 400 });
    }

    await ensureTablesExist();
    if (!(await setActiveCurrency(code))) {
      return NextResponse.json({ error: "货币不存在" }, { status: 404 });
    }

    return NextResponse.json(await getCurrencySettings());
  } catch (error) {
    console.error("更新当前货币失败:", error);
    return NextResponse.json({ error: "更新当前货币失败" }, { status: 500 });
  }
}
