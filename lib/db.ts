import { Pool, PoolClient } from "pg";

// 构建数据库连接配置
const dbConfig = process.env.POSTGRES_URL
  ? {
      // 远程数据库配置
      connectionString: process.env.POSTGRES_URL,
      ssl: {
        rejectUnauthorized: false, // 允许自签名证书
      },
    }
  : {
      // 本地 Docker 数据库配置
      host: process.env.POSTGRES_HOST || "localhost",
      user: process.env.POSTGRES_USER || "postgres",
      password: process.env.POSTGRES_PASSWORD,
      database: process.env.POSTGRES_DATABASE || "openwebui_monitor",
      ssl: false,
    };

// 创建连接池
export const pool = new Pool(dbConfig);

// 测试连接
pool.on("error", (err) => {
  console.error("Unexpected error on idle client", err);
  process.exit(-1);
});

export interface ModelPrice {
  id: string;
  name: string;
  input_price: number;
  output_price: number;
  updated_at: Date;
}

export interface UserUsageRecord {
  id: number;
  userId: number;
  nickname: string;
  useTime: Date;
  modelName: string;
  inputTokens: number;
  outputTokens: number;
  cost: number;
  balanceAfter: number;
}

export interface Currency {
  code: string;
  name: string;
  symbol: string;
  usd_rate: number;
}

// 确保表存在
export async function ensureTablesExist() {
  let client: PoolClient | null = null;
  try {
    client = await pool.connect();

    // 首先创建 users 表
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'user',
        balance NUMERIC(40, 6) NOT NULL DEFAULT 0,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 然后创建 model_prices 表
    await client.query(`
      CREATE TABLE IF NOT EXISTS model_prices (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        input_price NUMERIC(40, 6) DEFAULT 60,
        output_price NUMERIC(40, 6) DEFAULT 60,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 最后创建 user_usage_records 表
    await client.query(`
      CREATE TABLE IF NOT EXISTS user_usage_records (
        id SERIAL PRIMARY KEY,
        user_id TEXT NOT NULL,
        nickname VARCHAR(255) NOT NULL,
        use_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        model_name VARCHAR(255) NOT NULL,
        input_tokens INTEGER NOT NULL,
        output_tokens INTEGER NOT NULL,
        cost NUMERIC(40, 6) NOT NULL,
        balance_after NUMERIC(40, 6) NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id)
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS currencies (
        code VARCHAR(10) PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        symbol VARCHAR(10) NOT NULL,
        usd_rate NUMERIC(18, 8) NOT NULL CHECK (usd_rate > 0),
        CONSTRAINT currencies_usd_rate_unit_check
          CHECK (UPPER(BTRIM(code)) <> 'USD' OR usd_rate = 1)
      );
    `);

    await client.query(`
      INSERT INTO currencies (code, name, symbol, usd_rate)
      VALUES
        ('USD', 'US Dollar', '$', 1),
        ('CNY', 'Chinese Yuan', '¥', 7.2)
      ON CONFLICT (code) DO NOTHING;
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS currency_settings (
        id SMALLINT PRIMARY KEY CHECK (id = 1),
        active_currency_code VARCHAR(10) NOT NULL REFERENCES currencies(code)
      );
    `);

    await client.query(`
      INSERT INTO currency_settings (id, active_currency_code)
      VALUES (1, 'CNY')
      ON CONFLICT (id) DO NOTHING;
    `);

    await client.query(`
      DO $$
      BEGIN
        PERFORM pg_advisory_xact_lock(983701, 1);

        UPDATE currencies
        SET usd_rate = 1
        WHERE UPPER(BTRIM(code)) = 'USD' AND usd_rate <> 1;

        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'currencies_usd_rate_unit_check'
            AND conrelid = 'currencies'::regclass
        ) THEN
          ALTER TABLE currencies
          ADD CONSTRAINT currencies_usd_rate_unit_check
            CHECK (UPPER(BTRIM(code)) <> 'USD' OR usd_rate = 1);
        END IF;
      END $$;

      DO $$
      BEGIN
        PERFORM pg_advisory_xact_lock(983701, 1);

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'users'
            AND column_name = 'balance'
            AND (numeric_precision < 40 OR numeric_scale < 6)
        ) THEN
          ALTER TABLE users ALTER COLUMN balance TYPE NUMERIC(40, 6);
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'model_prices'
            AND column_name IN ('input_price', 'output_price')
            AND (numeric_precision < 40 OR numeric_scale < 6)
        ) THEN
          ALTER TABLE model_prices
            ALTER COLUMN input_price TYPE NUMERIC(40, 6),
            ALTER COLUMN output_price TYPE NUMERIC(40, 6);
        END IF;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'user_usage_records'
            AND column_name IN ('cost', 'balance_after')
            AND (numeric_precision < 40 OR numeric_scale < 6)
        ) THEN
          ALTER TABLE user_usage_records
            ALTER COLUMN cost TYPE NUMERIC(40, 6),
            ALTER COLUMN balance_after TYPE NUMERIC(40, 6);
        END IF;
      END $$;
    `);

    console.log("确保所有表已创建");
  } catch (error) {
    console.error("Database connection/initialization error:", error);
    throw error;
  } finally {
    if (client) {
      client.release();
    }
  }
}

export async function getCurrencySettings() {
  let client: PoolClient | null = null;
  try {
    client = await pool.connect();
    const [currencies, settings] = await Promise.all([
      client.query<Currency>(
        `SELECT code, name, symbol, usd_rate
         FROM currencies
         ORDER BY code`
      ),
      client.query<{ active_currency_code: string }>(
        `SELECT active_currency_code
         FROM currency_settings
         WHERE id = 1`
      ),
    ]);

    return {
      currencies: currencies.rows.map((currency) => ({
        ...currency,
        usd_rate: Number(currency.usd_rate),
      })),
      activeCurrency: settings.rows[0].active_currency_code,
    };
  } finally {
    if (client) {
      client.release();
    }
  }
}

export async function createCurrency(currency: Currency) {
  const result = await pool.query<Currency>(
    `INSERT INTO currencies (code, name, symbol, usd_rate)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (code) DO NOTHING
     RETURNING code, name, symbol, usd_rate`,
    [currency.code, currency.name, currency.symbol, currency.usd_rate]
  );
  return result.rows[0]
    ? { ...result.rows[0], usd_rate: Number(result.rows[0].usd_rate) }
    : null;
}

export async function updateCurrency(code: string, currency: Omit<Currency, "code">) {
  const result = await pool.query<Currency>(
    `UPDATE currencies
     SET name = $2, symbol = $3, usd_rate = $4
     WHERE code = $1
     RETURNING code, name, symbol, usd_rate`,
    [code, currency.name, currency.symbol, currency.usd_rate]
  );
  return result.rows[0]
    ? { ...result.rows[0], usd_rate: Number(result.rows[0].usd_rate) }
    : null;
}

export async function setActiveCurrency(code: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const current = await client.query<{
      active_currency_code: string;
      current_rate: string;
      new_rate: string;
    }>(
      `SELECT settings.active_currency_code,
              current_currency.usd_rate AS current_rate,
              new_currency.usd_rate AS new_rate
       FROM currency_settings AS settings
       JOIN currencies AS current_currency
         ON current_currency.code = settings.active_currency_code
       JOIN currencies AS new_currency ON new_currency.code = $1
       WHERE settings.id = 1
       FOR UPDATE OF settings, current_currency, new_currency`,
      [code]
    );

    if (current.rows.length === 0) {
      await client.query("ROLLBACK");
      return false;
    }

    const { active_currency_code, current_rate, new_rate } = current.rows[0];
    if (active_currency_code !== code) {
      await client.query(
        `UPDATE users
         SET balance = ROUND(balance * ($1::NUMERIC / $2::NUMERIC), 6)`,
        [new_rate, current_rate]
      );
      await client.query(
        `UPDATE model_prices
         SET input_price = ROUND(input_price * ($1::NUMERIC / $2::NUMERIC), 6),
             output_price = ROUND(output_price * ($1::NUMERIC / $2::NUMERIC), 6)`,
        [new_rate, current_rate]
      );
      await client.query(
        `UPDATE user_usage_records
         SET cost = ROUND(cost * ($1::NUMERIC / $2::NUMERIC), 6),
             balance_after = ROUND(balance_after * ($1::NUMERIC / $2::NUMERIC), 6)`,
        [new_rate, current_rate]
      );
      await client.query(
        `UPDATE currency_settings
         SET active_currency_code = $1
         WHERE id = 1`,
        [code]
      );
    }

    await client.query("COMMIT");
    return true;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// 获取模型价格，如果不存在则创建默认值
export async function getOrCreateModelPrice(
  id: string,
  name: string
): Promise<ModelPrice> {
  let client: PoolClient | null = null;
  try {
    client = await pool.connect();
    const result = await client.query<ModelPrice>(
      `INSERT INTO model_prices (id, name)
       VALUES ($1, $2)
       ON CONFLICT (id) DO UPDATE SET name = $2
       RETURNING *`,
      [id, name]
    );
    return result.rows[0];
  } catch (error) {
    console.error("Error in getOrCreateModelPrice:", error);
    throw error;
  } finally {
    if (client) {
      client.release();
    }
  }
}

// 更新模型价格
export async function updateModelPrice(
  id: string,
  input_price: number,
  output_price: number
): Promise<ModelPrice | null> {
  let client: PoolClient | null = null;
  try {
    client = await pool.connect();

    // 使用 CAST 确保数据类型正确
    const result = await client.query<ModelPrice>(
      `UPDATE model_prices 
       SET 
         input_price = CAST($2 AS NUMERIC(40,6)),
         output_price = CAST($3 AS NUMERIC(40,6)),
         updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [id, input_price, output_price]
    );

    if (result.rows[0]) {
      return {
        ...result.rows[0],
        input_price: Number(result.rows[0].input_price),
        output_price: Number(result.rows[0].output_price),
      };
    }
    return null;
  } catch (error) {
    console.error(`更新模型 ${id} 价格失败:`, error);
    throw error;
  } finally {
    if (client) {
      client.release();
    }
  }
}

// 添加一个初始化函数
export async function initDatabase() {
  try {
    await ensureTablesExist();
    // console.log("Database initialized successfully");
  } catch (error) {
    console.error("Failed to initialize database:", error);
    throw error;
  }
}

// 获取用户列表
export async function getUsers(page: number = 1, pageSize: number = 20) {
  let client: PoolClient | null = null;
  try {
    client = await pool.connect();
    const offset = (page - 1) * pageSize;

    const countResult = await client.query("SELECT COUNT(*) FROM users");
    const total = parseInt(countResult.rows[0].count);

    const result = await client.query(
      `SELECT id, email, name, role, balance
       FROM users
       ORDER BY id DESC
       LIMIT $1 OFFSET $2`,
      [pageSize, offset]
    );

    return {
      users: result.rows,
      total,
    };
  } catch (error) {
    console.error("Error in getUsers:", error);
    throw error;
  } finally {
    if (client) {
      client.release();
    }
  }
}

// 更新用户余额
export async function updateUserBalance(userId: string, balance: number) {
  let client: PoolClient | null = null;
  try {
    client = await pool.connect();
    const result = await client.query(
      `UPDATE users
       SET balance = $2
       WHERE id = $1
       RETURNING id, email, balance`,
      [userId, balance]
    );

    return result.rows[0];
  } catch (error) {
    console.error("Error in updateUserBalance:", error);
    throw error;
  } finally {
    if (client) {
      client.release();
    }
  }
}
