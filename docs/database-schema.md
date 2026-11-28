# 数据库表结构

> SQLite，单文件 `test.db`。表名 `TEST`。
> 本文档由 `PRAGMA table_info` 实测导出，与代码保持一致。

## 字段定义

| # | 字段 | 类型 | 非空 | 默认值 | 说明 |
|---|---|---|---|---|---|
| 1 | `id` | INTEGER | 是（主键） | — | 自增主键，删除后不重排、不复用 |
| 2 | `title` | TEXT | 是 | `''` | 标题。由模型生成；未分析时为空串 |
| 3 | `summary` | TEXT | 是 | `''` | 摘要，要求 3 句以内 |
| 4 | `content` | TEXT | 是 | `''` | 原文正文。抓取或粘贴后立即写入，后续分析不改动 |
| 5 | `url` | TEXT | 是 | `''` | 来源地址。纯文本输入时为空串 |
| 6 | `model` | TEXT | 否 | `NULL` | 分析时使用的模型名，如 `deepseek-chat` |
| 7 | `provider` | TEXT | 否 | `NULL` | 提供方，如 `openai-compat` / `mock` |
| 8 | `category` | TEXT | 是 | `'其他'` | 分类，取值见下方枚举 |
| 9 | `tags` | TEXT | 是 | `'[]'` | **JSON 数组字符串**，3–6 个标签 |
| 10 | `create_at` | TIMESTAMP | 是 | `CURRENT_TIMESTAMP` | 创建时间（UTC） |
| 11 | `update_at` | TIMESTAMP | 是 | `CURRENT_TIMESTAMP` | 更新时间，分析完成后刷新 |
| 12 | `status` | TEXT | 是 | `'pending'` | 处理状态，取值见下方枚举 |
| 13 | `error` | TEXT | 否 | `NULL` | 失败原因，成功时为 `NULL` |
| 14 | `source` | TEXT | 否 | `NULL` | 来源类型标记 |
| 15 | `keywords` | TEXT | 否 | `'[]'` | **JSON 数组字符串**，2–5 个核心术语 |

## 状态枚举 `status`

处理流水线依次经过：

```
pending ──→ fetching ──→ analyzing ──→ done
   │            │             │
   └────────────┴─────────────┴──→ failed
```

| 值 | 含义 |
|---|---|
| `pending` | 已入库，等待处理 |
| `fetching` | 正在抓取网页正文（纯文本输入会跳过此状态） |
| `analyzing` | 正在调用模型分析 |
| `done` | 分析完成，`error` 为 `NULL` |
| `failed` | 任一步骤失败，原因记在 `error` |

## 分类枚举 `category`

由提示词限定，模型只能从中选一个：

`技术/编程` · `安全/CTF` · `产品/设计` · `学习/教程` · `生活/效率` · `其他`

## 两个 JSON 字段的处理约定

`tags` 和 `keywords` 在数据库里是 TEXT，存取两侧都有转换：

**写入前**（`app/models.py` 的 `clean_recv`）：

模型返回值不可信，可能是 `null`、单个字符串、元组、或已编码的 JSON 串，
统一清洗成 `list[str]` 后再 `json.dumps` 入库。

**读取后**（`app/store.py` 的 `_to_list`）：

`json.loads` 解析后校验结果真的是 `list`，否则返回 `[]`。
这能挡住 `'null'` → `None`、`'123'` → `int`、`'"abc"'` → `str` 这类
「解析成功但类型不对」的情况。

> **注意**：`tags` 与 `keywords` 在代码里一律是 `list`，入库时 `json.dumps`。
> 但 `store.add()` 的默认参数目前仍是字符串 `'[]'`，与 `apply_analysis()`
> 接收 list 的约定不一致，属于待统一的技术债。

## 已知与设计文档的出入

| 本文档 / 实际 | 开发文档示例 | 说明 |
|---|---|---|
| `create_at` | `created_at` | 拼写差异，实际列名无 `ed` |
| `update_at` | `updated_at` | 同上 |
| `source` | `source_type` | 命名差异 |

前端直接读取实际列名，因此不受影响；若按开发文档示例写代码会取不到值。

## 索引建议

当前未建索引。数据量增长后可考虑：

- `category` — 分类筛选高频
- `status` — 查询失败条目
- 全文搜索暂用 `LIKE`，上千条后再考虑 FTS5
