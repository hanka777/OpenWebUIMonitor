import { NextRequest, NextResponse } from "next/server";
import { ensureTablesExist, updateCurrency } from "@/lib/db";
import { isAdminRequest } from "@/lib/admin-auth";

export async function PUT(
  request: NextRequest,
  { params }: { params: { code: string } }
) {
  if (!isAdminRequest(request)) {
    return NextResponse.json({ error: "未授权" }, { status: 401 });
  }

  try {
    let data: unknown;
    try {
      data = await request.json();
    } catch {
      return NextResponse.json({ error: "无效的货币数据" }, { status: 400 });
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return NextResponse.json({ error: "无效的货币数据" }, { status: 400 });
    }

    const body = data as Record<string, unknown>;
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const symbol = typeof body.symbol === "string" ? body.symbol.trim() : "";
    const usdRate = body.usd_rate;
    const code = params.code.toUpperCase();

    if (
      !name ||
      name.length > 100 ||
      !symbol ||
      symbol.length > 10 ||
      typeof usdRate !== "number" ||
      !Number.isFinite(usdRate) ||
      usdRate <= 0 ||
      usdRate >= 10_000_000_000 ||
      Number(usdRate.toFixed(8)) !== usdRate ||
      (code === "USD" && usdRate !== 1)
    ) {
      return NextResponse.json({ error: "无效的货币数据" }, { status: 400 });
    }

    await ensureTablesExist();
    const currency = await updateCurrency(code, {
      name,
      symbol,
      usd_rate: usdRate,
    });

    if (!currency) {
      return NextResponse.json({ error: "货币不存在" }, { status: 404 });
    }

    return NextResponse.json(currency);
  } catch (error) {
    console.error("更新货币失败:", error);
    return NextResponse.json({ error: "更新货币失败" }, { status: 500 });
  }
}
