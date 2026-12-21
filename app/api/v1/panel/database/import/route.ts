import { ensureTablesExist, pool } from "@/lib/db";
import { NextRequest, NextResponse } from "next/server";
import { PoolClient } from "pg";
import { isAdminRequest } from "@/lib/admin-auth";

export async function POST(req: NextRequest) {
  let client: PoolClient | null = null;

  try {
    if (!isAdminRequest(req)) {
      return NextResponse.json({ error: "未授权" }, { status: 401 });
    }

    const data = await req.json();

    // 验证数据格式
    if (!data.version || !data.data) {
      throw new Error("无效的导入数据格式");
    }

    const currencies: unknown = data.data.currencies;
    if (currencies !== undefined && !Array.isArray(currencies)) {
      return NextResponse.json(
        { success: false, error: "备份中的货币数据无效" },
        { status: 400 }
      );
    }

    const invalidUsdRate = (currencies as unknown[] | undefined)?.some(
      (currency) => {
        if (
          !currency ||
          typeof currency !== "object" ||
          Array.isArray(currency)
        ) {
          return false;
        }

        const record = currency as Record<string, unknown>;
        if (
          typeof record.code !== "string" ||
          record.code.trim().toUpperCase() !== "USD"
        ) {
          return false;
        }

        return (
          (typeof record.usd_rate !== "number" &&
            typeof record.usd_rate !== "string") ||
          Number(record.usd_rate) !== 1
        );
      }
    );
    if (invalidUsdRate) {
      return NextResponse.json(
        { success: false, error: "备份中的 USD 汇率必须为 1" },
        { status: 400 }
      );
    }

    await ensureTablesExist();
    // 获取数据库连接
    client = await pool.connect();

    // 开启事务
    await client.query("BEGIN");

    try {
      // 清空现有数据
      await client.query("TRUNCATE TABLE user_usage_records CASCADE");
      await client.query("TRUNCATE TABLE model_prices CASCADE");
      await client.query("TRUNCATE TABLE users CASCADE");

      if (data.data.currencies?.length) {
        for (const currency of data.data.currencies) {
          await client.query(
            `INSERT INTO currencies (code, name, symbol, usd_rate)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (code) DO UPDATE
             SET name = EXCLUDED.name,
                 symbol = EXCLUDED.symbol,
                 usd_rate = EXCLUDED.usd_rate`,
            [currency.code, currency.name, currency.symbol, currency.usd_rate]
          );
        }
      }

      const activeCurrency = data.data.active_currency || "CNY";
      const activeCurrencyResult = await client.query(
        `UPDATE currency_settings
         SET active_currency_code = $1
         WHERE id = 1
           AND EXISTS (SELECT 1 FROM currencies WHERE code = $1)`,
        [activeCurrency]
      );
      if (activeCurrencyResult.rowCount === 0) {
        throw new Error("备份中的当前货币不存在");
      }

      // 导入用户数据
      if (data.data.users?.length) {
        for (const user of data.data.users) {
          await client.query(
            `INSERT INTO users (id, email, name, role, balance)
             VALUES ($1, $2, $3, $4, $5)`,
            [user.id, user.email, user.name, user.role, user.balance]
          );
        }
      }

      // 导入模型价格
      if (data.data.model_prices?.length) {
        for (const price of data.data.model_prices) {
          await client.query(
            `INSERT INTO model_prices (id, name, input_price, output_price)
             VALUES ($1, $2, $3, $4)`,
            [price.id, price.name, price.input_price, price.output_price]
          );
        }
      }

      // 导入使用记录
      if (data.data.user_usage_records?.length) {
        for (const record of data.data.user_usage_records) {
          await client.query(
            `INSERT INTO user_usage_records (
              user_id, nickname, use_time, model_name, 
              input_tokens, output_tokens, cost, balance_after
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              record.user_id,
              record.nickname,
              record.use_time,
              record.model_name,
              record.input_tokens,
              record.output_tokens,
              record.cost,
              record.balance_after,
            ]
          );
        }
      }

      await client.query("COMMIT");

      return NextResponse.json({
        success: true,
        message: "数据导入成功",
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } catch (error) {
    console.error("导入数据库失败:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "导入数据库失败",
      },
      { status: 500 }
    );
  } finally {
    if (client) {
      client.release();
    }
  }
}
