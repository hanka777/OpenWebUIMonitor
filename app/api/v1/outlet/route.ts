import { NextResponse } from "next/server";
import { encode } from "gpt-tokenizer/model/gpt-4";
import { Pool, PoolClient } from "pg";
import { createClient, type QueryResultRow } from "@vercel/postgres";
import { getClient } from "@/lib/db/client";
import { ensureTablesExist } from "@/lib/db";

const isVercel = process.env.VERCEL === "1";

interface Message {
  role: string;
  content: string;
}

type DbClient = ReturnType<typeof createClient> | Pool;
type TransactionClient = ReturnType<typeof createClient> | PoolClient;

type CurrencyRow = QueryResultRow & { symbol: string };
type ModelPriceRow = QueryResultRow & {
  id: string;
  name: string;
  input_price: string | number;
  output_price: string | number;
};
type BalanceRow = QueryResultRow & { balance: string | number };

function queryTransaction<T extends QueryResultRow>(
  client: TransactionClient,
  text: string,
  values: (string | number | null | undefined)[] = []
) {
  if (isVercel) {
    return (client as ReturnType<typeof createClient>).query<T>({
      text,
      values,
    });
  }
  return (client as PoolClient).query<T>(text, values);
}

export async function POST(req: Request) {
  let pgClient: TransactionClient | null = null;
  let transactionStarted = false;

  try {
    await ensureTablesExist();
    const data = await req.json();
    const modelId = data.body.model;
    const userId = data.user.id;
    const userName = data.user.name || "Unknown User";

    const client = await getClient();
    pgClient = isVercel
      ? (client as ReturnType<typeof createClient>)
      : await (client as Pool).connect();

    await queryTransaction(pgClient, "BEGIN");
    transactionStarted = true;

    const currencyResult = await queryTransaction<CurrencyRow>(
      pgClient,
      `SELECT active_currency.symbol
       FROM currency_settings AS settings
       JOIN currencies AS active_currency
         ON active_currency.code = settings.active_currency_code
       WHERE settings.id = 1
       FOR SHARE OF settings, active_currency`
    );
    const currency = currencyResult.rows[0];
    if (!currency) {
      throw new Error("当前货币配置不存在");
    }

    const modelPriceResult = await queryTransaction<ModelPriceRow>(
      pgClient,
      `SELECT id, name, input_price, output_price
       FROM model_prices
       WHERE id = $1`,
      [modelId]
    );
    const modelPrice = modelPriceResult.rows[0];
    if (!modelPrice) {
      throw new Error(`未找到模型 ${modelId} 的价格信息`);
    }

    // 计算 tokens
    const lastMessage = data.body.messages[data.body.messages.length - 1];
    const outputTokens = encode(lastMessage.content).length;
    const totalTokens = data.body.messages.reduce(
      (sum: number, msg: Message) => sum + encode(msg.content).length,
      0
    );
    const inputTokens = totalTokens - outputTokens;

    // 计算成本
    const inputCost =
      (inputTokens / 1_000_000) * Number(modelPrice.input_price);
    const outputCost =
      (outputTokens / 1_000_000) * Number(modelPrice.output_price);
    const totalCost = Number((inputCost + outputCost).toFixed(6));

    // 获取并更新用户余额
    const userResult = await queryTransaction<BalanceRow>(
      pgClient,
      `UPDATE users 
       SET balance = balance - CAST($1 AS NUMERIC(40, 6))
       WHERE id = $2
       RETURNING balance`,
      [totalCost, userId]
    );

    if (userResult.rows.length === 0) {
      throw new Error("用户不存在");
    }

    const newBalance = Number(userResult.rows[0].balance);

    // 记录使用情况
    await queryTransaction(
      pgClient,
      `INSERT INTO user_usage_records (
        user_id, nickname, model_name, 
        input_tokens, output_tokens, 
        cost, balance_after
      ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        userId,
        userName,
        modelId,
        inputTokens,
        outputTokens,
        totalCost,
        newBalance,
      ]
    );

    await queryTransaction(pgClient, "COMMIT");
    transactionStarted = false;

    return NextResponse.json({
      success: true,
      inputTokens,
      outputTokens,
      totalCost,
      newBalance,
      currencySymbol: currency.symbol,
      message: "请求成功",
    });
  } catch (error) {
    if (pgClient && transactionStarted) {
      try {
        await queryTransaction(pgClient, "ROLLBACK");
      } catch (rollbackError) {
        console.error("Outlet rollback error:", rollbackError);
      }
    }
    console.error("Outlet error:", error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "处理请求时发生错误",
        error_type: error instanceof Error ? error.name : "UNKNOWN_ERROR",
      },
      { status: 500 }
    );
  } finally {
    // 只在非 Vercel 环境下释放连接
    if (!isVercel && pgClient && "release" in pgClient) {
      pgClient.release();
    }
  }
}
