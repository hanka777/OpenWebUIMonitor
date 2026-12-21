import { query } from "./client";

export interface User {
  id: string;
  email: string;
  name: string;
  role: string;
  balance: number;
}

export async function ensureUserTableExists() {
  const tableExists = await query(
    `SELECT EXISTS (
      SELECT FROM information_schema.tables 
      WHERE table_name = 'users'
    );`
  );

  if (tableExists.rows[0].exists) {
    await query(`
      DO $$
      BEGIN
        PERFORM pg_advisory_xact_lock(983701, 1);

        IF EXISTS (
          SELECT FROM information_schema.columns
          WHERE table_schema = current_schema()
            AND table_name = 'users'
            AND column_name = 'balance'
            AND (numeric_precision < 40 OR numeric_scale < 6)
        ) THEN
          ALTER TABLE users
            ALTER COLUMN balance TYPE NUMERIC(40, 6);
        END IF;
      END $$;
    `);

    const columnExists = await query(
      `SELECT EXISTS (
        SELECT FROM information_schema.columns 
        WHERE table_name = 'users' AND column_name = 'created_at'
      );`
    );

    if (!columnExists.rows[0].exists) {
      await query(
        `ALTER TABLE users 
         ADD COLUMN created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;`
      );
    }
  } else {
    await query(
      `CREATE TABLE users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        balance NUMERIC(40, 6) NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );`
    );

    await query(`CREATE INDEX IF NOT EXISTS users_email_idx ON users(email);`);
  }
}

export async function getOrCreateUser(userData: any) {
  const result = await query(
    `INSERT INTO users (id, email, name, role, balance)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE
     SET email = $2, name = $3
     RETURNING *`,
    [
      userData.id,
      userData.email,
      userData.name,
      userData.role || "user",
      process.env.INIT_BALANCE || "0",
    ]
  );

  return result.rows[0];
}

export async function updateUserBalance(
  userId: string,
  cost: number
): Promise<number> {
  await ensureUserTableExists();

  console.log("正在更新用户余额:", { userId, cost });

  const currentBalance = await query(
    `SELECT balance FROM users WHERE id = $1`,
    [userId]
  );
  console.log("当前余额:", currentBalance.rows[0]?.balance);

  const result = await query(
    `UPDATE users 
     SET balance = (
     CAST(balance AS NUMERIC(40,6)) -
     CAST($2 AS NUMERIC(40,6))
     )
     WHERE id = $1
     RETURNING balance;`,
    [userId, cost]
  );

  if (result.rows.length === 0) {
    throw new Error("用户不存在");
  }

  const newBalance = Number(result.rows[0].balance);
  console.log("余额更新完成:", {
    userId,
    cost: cost.toFixed(6),
    oldBalance: currentBalance.rows[0]?.balance,
    newBalance: newBalance.toFixed(6),
    diff: (Number(currentBalance.rows[0]?.balance) - newBalance).toFixed(6),
  });

  return newBalance;
}
