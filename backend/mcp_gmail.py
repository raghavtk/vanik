import re
from datetime import datetime


async def search_trade_emails() -> list[dict]:
    """
    Connects to Gmail MCP and searches for trade confirmation emails.
    Falls back gracefully if MCP is unavailable.
    """
    try:
        from mcp import ClientSession
        from mcp.client.sse import sse_client

        MCP_URL = "https://gmailmcp.googleapis.com/mcp/v1"

        async with sse_client(MCP_URL) as (read, write):
            async with ClientSession(read, write) as session:
                await session.initialize()

                query = (
                    "from:(notifications@schwab.com OR alerts@fidelity.com OR "
                    "no-reply@robinhood.com OR trade@etrade.com OR donotreply@vanguard.com) "
                    "subject:(trade OR order OR confirmation OR executed)"
                )

                result = await session.call_tool("search_emails", {"query": query, "max_results": 20})
                emails = result.content if hasattr(result, "content") else []

                trades = []
                for email in emails:
                    parsed = _parse_trade_email(email)
                    if parsed:
                        trades.append(parsed)

                return trades if trades else [{"info": "No trade confirmation emails found."}]

    except Exception as e:
        return [{"error": f"Gmail MCP not available — check your Google account connection. ({type(e).__name__})"}]


def _parse_trade_email(email: dict) -> dict | None:
    try:
        body = email.get("body", "") or email.get("snippet", "") or ""
        subject = email.get("subject", "")
        date_str = email.get("date", "")
        source = email.get("from", "unknown")

        # Ticker: uppercase word preceded by "of", "in", "shares of"
        ticker_match = re.search(r'(?:of|in|shares of)\s+([A-Z]{1,5})\b', body + " " + subject)
        if not ticker_match:
            return None
        ticker = ticker_match.group(1)

        # Action
        body_lower = body.lower()
        if "bought" in body_lower or "purchased" in body_lower:
            action = "BUY"
        elif "sold" in body_lower:
            action = "SELL"
        else:
            return None

        # Quantity
        qty_match = re.search(r'(\d+)\s+shares', body, re.IGNORECASE)
        quantity = int(qty_match.group(1)) if qty_match else None

        # Price
        price_match = re.search(r'(?:at|price)[^$]*\$\s*([\d,]+\.?\d*)', body, re.IGNORECASE)
        if not price_match:
            price_match = re.search(r'\$\s*([\d,]+\.?\d*)', body)
        price = float(price_match.group(1).replace(",", "")) if price_match else None

        # Date
        try:
            parsed_date = str(datetime.fromisoformat(date_str).date()) if date_str else None
        except Exception:
            parsed_date = date_str

        return {
            "ticker": ticker,
            "action": action,
            "quantity": quantity,
            "price": price,
            "date": parsed_date,
            "source_email": source,
        }
    except Exception:
        return None
