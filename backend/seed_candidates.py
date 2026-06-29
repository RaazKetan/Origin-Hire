"""Seed the local DB with sample candidates + real Gemini embeddings.

For local dev only — in prod the `candidates` table is populated by Origin.
Run from backend/:  python seed_candidates.py
"""

from app import llm, models
from app.database import SessionLocal, engine

CANDIDATES = [
    dict(name="Sarah Chen", title="Senior Full-Stack Engineer", location="San Francisco, CA",
         experience_years=8, skills=["JavaScript", "React", "Node.js", "TypeScript", "PostgreSQL", "AWS", "Docker"],
         summary="Full-stack engineer, 8y building scalable web apps; React, Node, cloud, led teams of 5+."),
    dict(name="Marcus Johnson", title="Machine Learning Engineer", location="New York, NY",
         experience_years=6, skills=["Python", "TensorFlow", "PyTorch", "NLP", "MLOps", "Deep Learning"],
         summary="ML engineer specializing in NLP and recommendation systems; deploys models to production."),
    dict(name="Priya Patel", title="DevOps Engineer", location="Austin, TX",
         experience_years=5, skills=["Kubernetes", "Docker", "Terraform", "AWS", "Jenkins", "Prometheus"],
         summary="DevOps engineer, expert in Kubernetes, Terraform and CI/CD; cut deploy time 70%."),
    dict(name="Alex Rodriguez", title="iOS Developer", location="Seattle, WA",
         experience_years=4, skills=["Swift", "SwiftUI", "iOS", "React Native", "Firebase"],
         summary="Mobile developer, published 10+ iOS apps with millions of downloads."),
    dict(name="Emily Watson", title="Senior Backend Engineer", location="Boston, MA",
         experience_years=7, skills=["Java", "Spring Boot", "Python", "Django", "PostgreSQL", "Kafka", "Microservices"],
         summary="Backend engineer in distributed systems; Java Spring Boot, 1M+ transactions/day."),
    dict(name="David Kim", title="Frontend Developer", location="Los Angeles, CA",
         experience_years=3, skills=["React", "TypeScript", "JavaScript", "Tailwind CSS", "Next.js", "Redux"],
         summary="Frontend developer building modern web apps in React/TypeScript; strong UX focus."),
    dict(name="Sophia Williams", title="AI Research Engineer", location="Cambridge, MA",
         experience_years=5, skills=["Python", "PyTorch", "TensorFlow", "Computer Vision", "NLP", "Deep Learning"],
         summary="AI research engineer; published in CVPR/NeurIPS; computer vision and model optimization."),
    dict(name="Jennifer Lee", title="Junior Software Engineer", location="Portland, OR",
         experience_years=1, skills=["JavaScript", "React", "Node.js", "MongoDB", "Express.js"],
         summary="Recent CS grad, 1y experience; strong foundation in JavaScript and modern web frameworks."),
    dict(name="Kevin Zhang", title="Site Reliability Engineer", location="San Jose, CA",
         experience_years=7, skills=["Kubernetes", "Prometheus", "Go", "Python", "Terraform", "AWS", "GCP"],
         summary="SRE ensuring high availability of distributed systems; 99.99% uptime, reduced MTTR 60%."),
    dict(name="Robert Taylor", title="Blockchain Developer", location="Miami, FL",
         experience_years=4, skills=["Solidity", "Ethereum", "Web3.js", "Smart Contracts", "Hardhat"],
         summary="Blockchain developer; built and audited DeFi protocols handling $10M+ TVL."),
]


def main():
    models.Candidate.__table__.create(engine, checkfirst=True)
    db = SessionLocal()
    if db.query(models.Candidate).count() > 0:
        print("candidates already seeded; skipping")
        return
    for i, c in enumerate(CANDIDATES, 1):
        text = f"{c['title']} {c['summary']} {' '.join(c['skills'])}"
        vec = llm.embed(text, task_type="RETRIEVAL_DOCUMENT")
        db.add(models.Candidate(
            name=c["name"], email=c["name"].lower().replace(" ", ".") + "@example.com",
            title=c["title"], location=c["location"],
            experience_years=c["experience_years"], skills=c["skills"],
            summary=c["summary"], candidate_vector=vec, is_active=True,
        ))
        print(f"  [{i}/{len(CANDIDATES)}] {c['name']}")
    db.commit()
    print(f"seeded {len(CANDIDATES)} candidates")


if __name__ == "__main__":
    main()
