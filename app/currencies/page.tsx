"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  Button,
  Form,
  Input,
  InputNumber,
  message,
  Space,
  Table,
  Tag,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCurrency } from "@/app/components/CurrencyProvider";

interface Currency {
  code: string;
  name: string;
  symbol: string;
  usd_rate: number;
}

interface CurrencyFormValues {
  code: string;
  name: string;
  symbol: string;
  usd_rate: number;
}

export default function CurrenciesPage() {
  const [form] = Form.useForm<CurrencyFormValues>();
  const [currencies, setCurrencies] = useState<Currency[]>([]);
  const [activeCurrency, setActiveCurrency] = useState("");
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const { currency, error: currencyError, refreshCurrency } = useCurrency();

  const fetchCurrencies = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/currencies");
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "获取货币列表失败");
      }

      setCurrencies(data.currencies);
      setActiveCurrency(data.activeCurrency);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCurrencies().catch((error: unknown) => {
      message.error(error instanceof Error ? error.message : "获取货币列表失败");
    });
  }, [fetchCurrencies]);

  const handleSave = async (values: CurrencyFormValues) => {
    setSaving(true);
    try {
      const response = await fetch(
        editingCode
          ? `/api/currencies/${encodeURIComponent(editingCode)}`
          : "/api/currencies",
        {
          method: editingCode ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...values,
            code: values.code.trim().toUpperCase(),
          }),
        }
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "保存货币失败");
      }

      message.success(editingCode ? "货币已更新" : "货币已创建");
      setEditingCode(null);
      form.resetFields();
      await fetchCurrencies();
      await refreshCurrency();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存货币失败");
    } finally {
      setSaving(false);
    }
  };

  const handleActivate = async (code: string) => {
    try {
      const response = await fetch("/api/currencies/active", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currencyCode: code }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || "切换货币失败");
      }

      setActiveCurrency(data.activeCurrency);
      setCurrencies(data.currencies);
      await refreshCurrency();
      message.success(`已切换为 ${code}，余额、价格和历史记录已按汇率换算`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "切换货币失败");
    }
  };

  const handleEdit = (record: Currency) => {
    setEditingCode(record.code);
    form.setFieldsValue(record);
  };

  const handleCancelEdit = () => {
    setEditingCode(null);
    form.resetFields();
  };

  const columns: ColumnsType<Currency> = [
    { title: "代码", dataIndex: "code", key: "code" },
    { title: "名称", dataIndex: "name", key: "name" },
    { title: "符号", dataIndex: "symbol", key: "symbol" },
    {
      title: "每 1 USD 可兑换",
      dataIndex: "usd_rate",
      key: "usd_rate",
      render: (rate: number, record) => `${Number(rate).toFixed(8)} ${record.code}`,
    },
    {
      title: "状态",
      key: "status",
      render: (_, record) =>
        record.code === activeCurrency ? <Tag color="blue">使用中</Tag> : null,
    },
    {
      title: "操作",
      key: "actions",
      render: (_, record) => (
        <Space>
          <Button
            size="small"
            disabled={record.code === activeCurrency}
            onClick={() => handleActivate(record.code)}
          >
            设为当前
          </Button>
          <Button size="small" onClick={() => handleEdit(record)}>
            编辑
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <div className="p-4 pt-20 sm:p-6 sm:pt-24">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-800">货币设置</h1>
        <p className="mt-2 text-sm text-gray-500">
          汇率表示 1 USD 可兑换的货币数量。切换当前货币时，用户余额、模型价格和历史记录将一并换算。
        </p>
        <p className="mt-1 text-sm text-gray-500">
          当前货币：{currency.code}（{currency.symbol}）
        </p>
      </div>

      {currencyError && (
        <Alert
          className="mb-4"
          type="error"
          showIcon
          message={currencyError}
        />
      )}

      <div className="mb-6 rounded-lg bg-white p-4 shadow-sm sm:p-6">
        <h2 className="mb-4 text-lg font-semibold">
          {editingCode ? `编辑 ${editingCode}` : "添加货币"}
        </h2>
        <Form
          form={form}
          layout="vertical"
          initialValues={{ usd_rate: 1 }}
          onFinish={handleSave}
          className="grid gap-x-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          <Form.Item
            label="代码"
            name="code"
            rules={[
              { required: true, message: "请输入货币代码" },
              {
                pattern: /^[A-Za-z][A-Za-z0-9]{2,9}$/,
                message: "代码须为 3-10 位字母或数字，并以字母开头",
              },
            ]}
          >
            <Input
              maxLength={10}
              disabled={Boolean(editingCode)}
              placeholder="例如 BRL"
            />
          </Form.Item>
          <Form.Item
            label="名称"
            name="name"
            rules={[{ required: true, message: "请输入货币名称" }]}
          >
            <Input maxLength={100} placeholder="例如 Brazilian Real" />
          </Form.Item>
          <Form.Item
            label="符号"
            name="symbol"
            rules={[{ required: true, message: "请输入货币符号" }]}
          >
            <Input maxLength={10} placeholder="例如 R$" />
          </Form.Item>
          <Form.Item
            label="每 1 USD 可兑换"
            name="usd_rate"
            rules={[{ required: true, message: "请输入兑换因子" }]}
          >
            <InputNumber
              className="w-full"
              min={0.00000001}
              max={9_999_999_999}
              precision={8}
              placeholder="例如 5.00"
            />
          </Form.Item>
          <Form.Item className="sm:col-span-2 lg:col-span-4">
            <Space>
              <Button type="primary" htmlType="submit" loading={saving}>
                {editingCode ? "保存修改" : "添加货币"}
              </Button>
              {editingCode && (
                <Button onClick={handleCancelEdit}>取消</Button>
              )}
            </Space>
          </Form.Item>
        </Form>
      </div>

      <Table
        columns={columns}
        dataSource={currencies}
        rowKey="code"
        loading={loading}
        pagination={false}
        scroll={{ x: 700 }}
      />
    </div>
  );
}
