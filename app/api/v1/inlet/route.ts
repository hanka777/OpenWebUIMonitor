import { NextResponse } from "next/server";
import { query } from "@/lib/db/client";
import { ensureTablesExist } from "@/lib/db";
import { getOrCreateUser } from "@/lib/db/users";

export async function POST(req: Request) {
  try {
    const data = await req.json();
    await ensureTablesExist();
    await getOrCreateUser(data.user);
    const result = await query(
      `SELECT users.balance, currency.symbol AS currency_symbol
      FROM users
      JOIN currency_settings AS settings ON settings.id = 1
      JOIN currencies AS currency
        ON currency.code = settings.active_currency_code
      WHERE users.id = $1`,
      [data.user.id]
    );

    const user = result.rows[0];
    if (!user) {
      throw new Error("当前货币配置不存在");
    }

    return NextResponse.json({
      success: true,
      balance: Number(user.balance),
      currencySymbol: user.currency_symbol,
      message: "请求成功",
    });
  } catch (error) {
    console.error("Inlet error:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "处理请求时发生错误",
        error_type: error instanceof Error ? error.name : "UNKNOWN_ERROR",
      },
      { status: 500 }
    );
  }
}
