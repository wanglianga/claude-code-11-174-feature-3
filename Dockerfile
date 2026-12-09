# 补偿核验工作台一键启动镜像（仅依赖 Python 标准库）
FROM python:3.12-slim

WORKDIR /app
COPY lab.py ./
COPY dist ./dist

ENV LAB_PORT=8000
EXPOSE 8000

CMD ["python", "lab.py", "dist"]
