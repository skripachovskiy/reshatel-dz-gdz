import math
import re

def calculate(tool, text):
    s=text.strip()
    if tool=="words":
        words=len(re.findall(r"[^\W_]+",s))
        return f"Слов — {words}\nСимволов с пробелами — {len(s)}\nБез пробелов — {len(''.join(s.split()))}"
    if tool=="vowels":
        return "\n".join(f"{word} — {sum(c in 'аяоеёуюыиэ' for c in word.lower())} слог(а)" for word in s.split())
    if tool=="binary" and re.fullmatch(r"[0-9]{1,15}",s):
        return f"Двоичная запись — {int(s):b}\nШестнадцатеричная — {int(s):X}"
    try:
        values=list(map(float,s.replace(",",".").split()))
        if not values or not all(math.isfinite(x) and abs(x)<1e100 for x in values):
            raise ValueError()
        if tool=="average":
            total=sum(values)
            return f"Сумма — {total:.12g}\nСреднее — {total/len(values):.12g}"
        a,b=values
        if tool=="percent":
            return f"{a:g}% от {b:g} = {a*b/100:.12g}"
        if tool=="rect" and min(a,b)>0:
            return f"S = {a:g} × {b:g} = {a*b:.12g}\nP = 2 × ({a:g} + {b:g}) = {2*(a+b):.12g}"
        if tool=="speed" and a>=0 and b>0 and math.isfinite(a/b):
            return f"v = s / t = {a:g} / {b:g} = {a/b:.12g} км/ч"
    except (ValueError,OverflowError):
        pass
    raise ValueError("Проверь ввод по примеру в поле задания.")
