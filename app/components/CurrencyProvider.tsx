"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

export interface Currency {
  code: string;
  name: string;
  symbol: string;
  usd_rate: number;
}

interface CurrencyContextValue {
  currency: Currency;
  error: string | null;
  refreshCurrency: () => Promise<void>;
}

const defaultCurrency: Currency = {
  code: "CNY",
  name: "Chinese Yuan",
  symbol: "¥",
  usd_rate: 7.2,
};

const CurrencyContext = createContext<CurrencyContextValue | null>(null);

export function useCurrency() {
  const context = useContext(CurrencyContext);
  if (!context) {
    throw new Error("useCurrency must be used within CurrencyProvider");
  }
  return context;
}

export default function CurrencyProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [currency, setCurrency] = useState(defaultCurrency);
  const [error, setError] = useState<string | null>(null);

  const refreshCurrency = useCallback(async () => {
    const response = await fetch("/api/currencies");
    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || "获取当前货币失败");
    }

    const activeCurrency = data.currencies.find(
      (item: Currency) => item.code === data.activeCurrency
    );
    if (!activeCurrency) {
      throw new Error("当前货币未配置");
    }

    setCurrency({
      ...activeCurrency,
      usd_rate: Number(activeCurrency.usd_rate),
    });
    setError(null);
  }, []);

  useEffect(() => {
    refreshCurrency().catch((loadError: unknown) => {
      console.error("加载货币设置失败:", loadError);
      setError(
        loadError instanceof Error ? loadError.message : "加载货币设置失败"
      );
    });
  }, [refreshCurrency]);

  const value = useMemo(
    () => ({ currency, error, refreshCurrency }),
    [currency, error, refreshCurrency]
  );

  return (
    <CurrencyContext.Provider value={value}>
      {children}
    </CurrencyContext.Provider>
  );
}
