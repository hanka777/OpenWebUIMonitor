from typing import Optional, Callable, Any, Awaitable
from pydantic import Field, BaseModel
import requests
import time
from open_webui.utils.misc import get_last_assistant_message


class Filter:
    class Valves(BaseModel):
        API_ENDPOINT: str = Field(
            default="", description="The base URL for the API endpoint."
        )
        API_KEY: str = Field(default="", description="API key for authentication.")
        priority: int = Field(
            default=5, description="Priority level for the filter operations."
        )
        show_cost: bool = Field(default=True, description="Display cost information")
        show_balance: bool = Field(
            default=True, description="Display balance information"
        )
        show_tokens: bool = Field(default=True, description="Display token usage")

    def __init__(self):
        self.type = "filter"
        self.name = "OpenWebUI Monitor"
        self.valves = self.Valves()
        self.outage = False
        self.start_time = None

    def clean_content(self, content: str) -> str:
        """清理消息中的统计信息"""
        last_index = content.rfind("\u200B输入")
        if last_index != -1:
            return content[:last_index].strip()
        return content

    def inlet(
        self, body: dict, user: Optional[dict] = None, __user__: dict = {}
    ) -> dict:
        self.start_time = time.time()

        if "messages" in body and isinstance(body["messages"], list):
            for message in body["messages"]:
                if "content" in message and isinstance(message["content"], str):
                    message["content"] = self.clean_content(message["content"])

        try:
            post_url = f"{self.valves.API_ENDPOINT}/api/v1/inlet"
            headers = {"Authorization": f"Bearer {self.valves.API_KEY}"}
            response = requests.post(
                post_url, headers=headers, json={"user": __user__, "body": body}
            )

            if response.status_code == 401:
                return body

            response.raise_for_status()
            response_data = response.json()

            if not response_data.get("success"):
                error_msg = response_data.get("error", "未知错误")
                error_type = response_data.get("error_type", "UNKNOWN_ERROR")
                raise Exception(f"请求失败: [{error_type}] {error_msg}")

            self.outage = response_data.get("balance", 0) <= 0
            if self.outage:
                currency_symbol = response_data.get("currencySymbol", "¥")
                raise Exception(
                    f"余额不足: 当前余额 `{currency_symbol}{response_data['balance']:.4f}`"
                )

            return body

        except requests.exceptions.RequestException as e:
            if (
                isinstance(e, requests.exceptions.HTTPError)
                and e.response.status_code == 401
            ):
                return body
            raise Exception(f"网络请求失败: {str(e)}")
        except Exception as e:
            raise Exception(f"处理请求时发生错误: {str(e)}")

    async def outlet(
        self,
        body: dict,
        user: Optional[dict] = None,
        __user__: dict = {},
        __event_emitter__: Callable[[Any], Awaitable[None]] = None,
    ) -> dict:
        if self.outage:
            return body

        if "messages" in body and isinstance(body["messages"], list):
            for message in body["messages"]:
                if "content" in message and isinstance(message["content"], str):
                    message["content"] = self.clean_content(message["content"])

        try:
            post_url = f"{self.valves.API_ENDPOINT}/api/v1/outlet"
            headers = {"Authorization": f"Bearer {self.valves.API_KEY}"}
            request_data = {"user": __user__, "body": body}

            response = requests.post(post_url, headers=headers, json=request_data)

            if response.status_code == 401:
                if __event_emitter__:
                    await __event_emitter__(
                        {
                            "type": "status",
                            "data": {
                                "description": "API密钥验证失败",
                                "done": True,
                            },
                        }
                    )
                return body

            response.raise_for_status()
            result = response.json()

            if not result.get("success"):
                error_msg = result.get("error", "未知错误")
                error_type = result.get("error_type", "UNKNOWN_ERROR")
                raise Exception(f"请求失败: [{error_type}] {error_msg}")

            # 获取统计数据
            input_tokens = result["inputTokens"]
            output_tokens = result["outputTokens"]
            total_cost = result["totalCost"]
            new_balance = result["newBalance"]
            currency_symbol = result.get("currencySymbol", "¥")

            # 构建状态栏显示的统计信息
            stats_array = []

            if self.valves.show_cost:
                stats_array.append(f"费用: {currency_symbol}{total_cost:.4f}")
            if self.valves.show_balance:
                stats_array.append(f"余额: {currency_symbol}{new_balance:.4f}")
            if self.valves.show_tokens:
                stats_array.append(f"Token: {input_tokens}+{output_tokens}")

            # 计算耗时（如果有start_time）
            if self.start_time:
                elapsed_time = time.time() - self.start_time
                stats_array.append(f"耗时: {elapsed_time:.2f}s")

            stats = " | ".join(stat for stat in stats_array)

            # 发送状态更新
            if __event_emitter__:
                await __event_emitter__(
                    {
                        "type": "status",
                        "data": {
                            "description": stats,
                            "done": True,
                        },
                    }
                )

            return body

        except requests.exceptions.RequestException as e:
            if (
                isinstance(e, requests.exceptions.HTTPError)
                and e.response.status_code == 401
            ):
                if __event_emitter__:
                    await __event_emitter__(
                        {
                            "type": "status",
                            "data": {
                                "description": "API密钥验证失败",
                                "done": True,
                            },
                        }
                    )
                return body
            raise Exception(f"网络请求失败: {str(e)}")
        except Exception as e:
            if __event_emitter__:
                await __event_emitter__(
                    {
                        "type": "status",
                        "data": {
                            "description": f"错误: {str(e)}",
                            "done": True,
                        },
                    }
                )
            raise Exception(f"处理请求时发生错误: {str(e)}")
