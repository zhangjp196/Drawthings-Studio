"""运行时单例：漫画 / 短剧门面与独立小说流水线。

放在独立模块里，供 API 路由与后台任务协调器共享同一实例，避免循环导入。
"""

from config import data_dir
from services.pipeline import Pipeline
from services.pipeline_novel import NovelPipeline

pipeline = Pipeline(data_dir)
novel = NovelPipeline(data_dir)

__all__ = ["novel", "pipeline"]
