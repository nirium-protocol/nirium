from setuptools import setup, find_packages

setup(
    name="nirium",
    version="0.15.0",
    package_dir={"": "src"},
    packages=find_packages(where="src"),
    install_requires=[
        "websockets>=13.0",
        "aiohttp>=3.9.0",
        "stellar-sdk>=17.0.1,<18.0.0",
    ],
    extras_require={
        "langchain": ["langchain-core>=0.3.0"],
        "pq": ["cryptography>=51.0.0"],
        "test": [
            "pytest>=8.0.0",
            "pytest-asyncio>=0.23.0",
            "langchain-core>=0.3.0",
            "cryptography>=51.0.0",
        ],
    },
    author="Nirium Team",
    description="Pay per request in USDC on Stellar (x402) from Python and AI agents, with a spending cap and receipts anyone can verify. Non-custodial.",
    keywords=["stellar", "x402", "usdc", "payments", "pay-per-request", "ai-agents", "agentic-payments", "receipts", "audit-trail", "post-quantum", "ml-dsa"],
    python_requires=">=3.10",
)
