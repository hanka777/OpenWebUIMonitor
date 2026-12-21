import { NextResponse } from "next/server";
import { query } from "@/lib/db/client";
import { ensureTablesExist } from "@/lib/db";

export async function POST(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    let data: unknown;
    try {
      data = await request.json();
    } catch {
      return NextResponse.json({ error: "充值数据无效" }, { status: 400 });
    }

    const amount =
      data && typeof data === "object" && !Array.isArray(data)
        ? (data as Record<string, unknown>).amount
        : undefined;

    if (
      typeof amount !== "number" ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > 9_999_999_999.999999 ||
      Number(amount.toFixed(6)) !== amount
    ) {
      return NextResponse.json(
        { error: "金额必须为正数且最多保留 6 位小数" },
        { status: 400 }
      );
    }

    await ensureTablesExist();
    const result = await query(
      `UPDATE users
       SET balance = balance + CAST($1 AS NUMERIC(40, 6))
       WHERE id = $2
       RETURNING id, balance`,
      [amount, params.id]
    );

    if (result.rows.length === 0) {
      return NextResponse.json({ error: "用户不存在" }, { status: 404 });
    }

    return NextResponse.json({
      success: true,
      user: {
        ...result.rows[0],
        balance: Number(result.rows[0].balance),
      },
    });
  } catch (error) {
    console.error("用户余额充值失败:", error);
    return NextResponse.json({ error: "用户余额充值失败" }, { status: 500 });
  }
}
