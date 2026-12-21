import { ensureTablesExist, pool } from "@/lib/db";
import { NextResponse } from "next/server";
import { PoolClient } from "pg";

export const dynamic = "force-dynamic";

export async function GET() {
  let client: PoolClient | null = null;
  let transactionStarted = false;

  try {
    await ensureTablesExist();
    // 获取数据库连接
    client = await pool.connect();

    await client.query(
      "BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY"
    );
    transactionStarted = true;

    // 获取所有表的数据
    const users = await client.query("SELECT * FROM users ORDER BY id");
    const modelPrices = await client.query(
      "SELECT * FROM model_prices ORDER BY id"
    );
    const records = await client.query(
      "SELECT * FROM user_usage_records ORDER BY id"
    );
    const currencies = await client.query(
      "SELECT code, name, symbol, usd_rate FROM currencies ORDER BY code"
    );
    const currencySettings = await client.query(
      "SELECT active_currency_code FROM currency_settings WHERE id = 1"
    );

    // 构建导出数据结构
    const exportData = {
      version: "1.0",
      timestamp: new Date().toISOString(),
      data: {
        users: users.rows,
        model_prices: modelPrices.rows,
        user_usage_records: records.rows,
        currencies: currencies.rows,
        active_currency: currencySettings.rows[0].active_currency_code,
      },
    };

    await client.query("COMMIT");
    transactionStarted = false;

    // 设置响应头
    const headers = new Headers();
    headers.set("Content-Type", "application/json");
    headers.set(
      "Content-Disposition",
      `attachment; filename=openwebui_monitor_backup_${
        new Date().toISOString().split("T")[0]
      }.json`
    );

    return new Response(JSON.stringify(exportData, null, 2), {
      headers,
    });
  } catch (error) {
    console.error("导出数据库失败:", error);
    if (client && transactionStarted) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("导出数据库事务回滚失败:", rollbackError);
      }
    }
    return NextResponse.json({ error: "导出数据库失败" }, { status: 500 });
  } finally {
    if (client) {
      client.release();
    }
  }
}
