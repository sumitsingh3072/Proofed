"""Per-account limits. The UI reads these from /me/usage; the API enforces them."""

FILE_MB = 10
FILE_PAGES = 200
FILES = 20
STORAGE_MB = 30
QUESTIONS_PER_DAY = 30
SECTIONS = 1500

ALLOWED_TYPES = {"pdf": "PDF", "docx": "DOCX", "pptx": "PPTX", "html": "HTML", "htm": "HTML"}


def as_dict() -> dict:
    return {
        "fileMb": FILE_MB,
        "filePages": FILE_PAGES,
        "files": FILES,
        "storageMb": STORAGE_MB,
        "questionsPerDay": QUESTIONS_PER_DAY,
        "sections": SECTIONS,
    }
