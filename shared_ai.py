"""Shared online inference for the homework portal. No photos on disk."""
import base64
import hashlib
import json
import threading
import time
import urllib.request
from urllib.error import HTTPError

ENDPOINT = "https://prithivmlmods-qwen3-vl-outpost.hf.space/gradio_api/call/run_router"
MODEL = "Qwen3-VL-8B-Instruct"
_slots = threading.BoundedSemaphore(2)
PROMPT = ("Ты школьный репетитор. Пиши по-русски, без LaTeX, формулы обычными символами. "
          "Начни с короткого заголовка по теме без разметки, затем приведи условие и решение, выдели ответ. "
          "Сохрани нумерацию и реши все задания, если ученик не попросил конкретный номер. "
          "Если текст не читается, попроси уточнить, не выдумывай данные.")


from pathlib import Path

LESSONS=json.loads(Path(__file__).with_name("lessons.json").read_text(encoding="utf8"))
CATALOG=[dict(id=str(i),name=name,filters=[dict(id=k,name=n,placeholder=p) for k,n,p in fs])
         for i,(name,*fs) in enumerate([["Математика",["percent","Проценты","Процент и число, например 15 200"],["average","Среднее","Числа через пробел"],["rect","Прямоугольник","Длина и ширина через пробел"]],["Русский язык",["words","Слова и символы","Текст"],["vowels","Число слогов","Слова через пробел"]],["Физика",["speed","Скорость","Расстояние в км и время в часах через пробел"]],["Информатика",["binary","Системы счисления","Целое положительное число"]]])]

def task(payload):
    kind = payload.get("kind")
    note = str(payload.get("query", "")).strip()
    image = payload.get("image", "")
    if kind not in ("photo", "text", "offline") or len(note)>6000:
        raise ValueError("Проверьте тип задания и длину текста (до 6000 символов).")
    if kind != "photo" and not note:
        raise ValueError("Введите задание.")
    if kind != "offline":
        if not isinstance(image, str) or not image.startswith("data:image/jpeg;base64,") or len(image)>12000000:
            raise ValueError("Загрузите изображение до 9 МБ.")
        raw = base64.b64decode(image.split(",",1)[1],validate=True)
        if not raw.startswith(b"\xff\xd8\xff"):
            raise ValueError("Некорректное изображение.")
    subject = str(payload.get("subject",""))[:40]
    tool = str(payload.get("tool",""))[:60]
    parts = [MODEL,kind,note,subject,tool,image if kind=="photo" else ""]
    digest = hashlib.sha256(json.dumps(parts,ensure_ascii=False).encode()).hexdigest()
    return digest,kind,note,image,subject,tool


def generate(kind,note,image,subject,tool):
    if kind=="offline":
        from arithmetic import calculate
        name=next((f["name"] for s in CATALOG if s["id"]==subject for f in s["filters"] if f["id"]==tool),None)
        if not name:
            raise ValueError("Выберите инструмент.")
        return (name+" · "+note)[:90], calculate(tool,note)
    lesson=next((s for s in LESSONS if s["id"]==subject),None)
    context=""
    if lesson:
        topic=next((t["name"] for t in lesson["filters"] if t["id"]==tool),"")
        context=lesson["name"]+(" · "+topic if topic else "")
        note="Предмет и тип задания: "+context+"\n"+note
    if not _slots.acquire(blocking=False):
        raise RuntimeError("Сейчас оба места заняты. Повторите запрос немного позже.")
    try:
        prompt=PROMPT+("\nТекст задания имеет приоритет над картинкой. " if kind=="text" else "\nУточнение ученика. ")+note
        payload={"data":[MODEL,prompt,image,1100,0.2,0.9,50,1.05,45]}
        req=urllib.request.Request(ENDPOINT,json.dumps(payload).encode(),{"Content-Type":"application/json"})
        with urllib.request.urlopen(req,timeout=25) as start:
            event_id=json.load(start)["event_id"]
        with urllib.request.urlopen(ENDPOINT+"/"+event_id,timeout=90) as stream:
            deadline=time.monotonic()+145
            event=""
            for raw in stream:
                if time.monotonic()>deadline:
                    break
                line=raw.decode().strip()
                if line.startswith("event:"):
                    event=line[6:].strip()
                if event=="error":
                    break
                if event=="complete" and line.startswith("data:"):
                    answer=json.loads(line[5:])[0].strip()
                    if not answer or answer.startswith("[ERROR]"):
                        break
                    title=note[:90] if kind=="text" else answer.splitlines()[0].strip("#* ")[:90]
                    return ((context+" · " if context else "")+(title if kind=="photo" else note.split("\n",1)[-1]))[:90] or "Задание по фото",answer
    except HTTPError as exc:
        if exc.code==429:
            raise RuntimeError("Исчерпан общий лимит ИИ. Используйте встроенные инструменты.") from None
    except (OSError,ValueError,TypeError,KeyError,IndexError,AttributeError):
        pass
    finally:
        _slots.release()
    raise RuntimeError("Сервис ИИ не ответил или исчерпан общий лимит. Повторите позже либо выберите «Инструменты».")
