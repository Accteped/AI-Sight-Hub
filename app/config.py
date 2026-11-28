import os
from dotenv import load_dotenv
load_dotenv()

class Config:
    def __init__(self):
        self.LLM_PROVIDER = os.getenv('LLM_PROVIDER','mock')
        self.LLM_BASE_URL = os.getenv('LLM_BASE_URL','https://api.deepseek.com/v1')
        self.LLM_API_KEY = os.getenv('LLM_API_KEY','')
        self.LLM_MODEL = os.getenv('LLM_MODEL', None)
        self.LLM_TIMEOUT = float(os.getenv('LLM_TIMEOUT', 120))
        self.LLM_TEMPERATURE = float(os.getenv('LLM_TEMPERATURE', 0.2))
        self.OLLAMA_URL = os.getenv('OLLAMA_URL','http://127.0.0.1:11434')
        self.OLLAMA_MODEL = os.getenv('OLLAMA_MODEL','qwen2.5:7b')

        provider = (self.LLM_PROVIDER or '').strip().lower()

        if provider == 'mock':
            # mock 不走真实模型，模型名必须固定，
            # 否则 .env 里残留的 LLM_MODEL 会让界面显示成真实模型
            self.LLM_MODEL = 'mock-rules-v1'
            self.LLM_BASE_URL = ''
        elif provider == 'ollama':
            self.LLM_MODEL = self.LLM_MODEL or self.OLLAMA_MODEL
            self.LLM_BASE_URL = self.OLLAMA_URL
        else:
            self.LLM_MODEL = self.LLM_MODEL or 'deepseek-chat'
    def get_config(self):
        json_config = {"llm":{"provider":self.LLM_PROVIDER,
                    "model":self.LLM_MODEL,
                    "timeout":self.LLM_TIMEOUT,
                    "base_url":self.LLM_BASE_URL,
                    "temperature":self.LLM_TEMPERATURE,
                    'has_key':bool(self.LLM_API_KEY)}
        }
        return json_config

    def resolve_provider(self):
        """算出实际生效的 provider，供 build_client 与 /api/config 共用。

        唯一事实来源：openai 但缺 Key 时降级为 mock，其他情况原样返回。
        返回 (实际provider, 是否发生过降级)。
        """
        requested = (self.LLM_PROVIDER or '').strip().lower()
        if requested == 'openai' and not self.LLM_API_KEY:
            return 'mock', True
        return requested, False

    def get_config_effective(self):
        """上报实际生效的配置，避免前端把降级后的 mock 误显示成真实模型。"""
        actual, degraded = self.resolve_provider()
        cfg = self.get_config()
        cfg['llm']['provider'] = actual
        cfg['llm']['requested_provider'] = self.LLM_PROVIDER
        cfg['llm']['degraded'] = degraded
        if degraded:
            cfg['llm']['model'] = 'mock-rules-v1'
        return cfg
