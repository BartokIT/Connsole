//! Lettura delle richieste HTTP del server MCP locale.

use tokio::io::{AsyncRead, AsyncReadExt};

pub const MAX_HEAD_BYTES: usize = 64 * 1024;
pub const MAX_BODY_BYTES: usize = 1024 * 1024;

#[derive(Debug, PartialEq, Eq)]
pub struct RequestHead {
    pub method: String,
    pub content_length: usize,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Rejected {
    Unauthorized,
    BodyTooLarge,
    BadRequest,
}

impl Rejected {
    pub fn response(&self) -> &'static str {
        match self {
            Self::Unauthorized => "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: 29\r\nConnection: close\r\n\r\n{\"error\":\"invalid_mcp_token\"}",
            Self::BodyTooLarge => "HTTP/1.1 413 Payload Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            Self::BadRequest => "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        }
    }
}

/// Confronto che non rivela, dal tempo impiegato, quanti caratteri iniziali sono giusti.
fn same_secret(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0, |diff, (x, y)| diff | (x ^ y)) == 0
}

/// Controlla il token prima di tutto il resto: chi non lo conosce non fa leggere altro al server.
pub fn parse_head(head: &str, token: &str) -> Result<RequestHead, Rejected> {
    let mut lines = head.lines();
    let method = lines.next().and_then(|line| line.split_whitespace().next());
    let headers: Vec<(&str, &str)> = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(name, value)| (name.trim(), value.trim()))
        .collect();
    let header = |wanted: &str| {
        headers.iter().find(|(name, _)| name.eq_ignore_ascii_case(wanted)).map(|(_, value)| *value)
    };

    let authorized = header("authorization")
        .and_then(|value| value.split_once(' '))
        .is_some_and(|(scheme, sent)| {
            scheme.eq_ignore_ascii_case("bearer") && same_secret(sent.trim(), token)
        });
    if !authorized {
        return Err(Rejected::Unauthorized);
    }

    let content_length = match header("content-length") {
        Some(value) => value.parse::<usize>().map_err(|_| Rejected::BadRequest)?,
        None => 0,
    };
    if content_length > MAX_BODY_BYTES {
        return Err(Rejected::BodyTooLarge);
    }
    Ok(RequestHead {
        method: method.ok_or(Rejected::BadRequest)?.to_ascii_uppercase(),
        content_length,
    })
}

/// Legge una richiesta: l'intestazione fino a `\r\n\r\n`, poi `Content-Length` byte di corpo.
/// Il corpo si legge solo dopo aver controllato il token.
pub async fn read_request<S>(
    stream: &mut S,
    token: &str,
) -> std::io::Result<Result<(RequestHead, String), Rejected>>
where
    S: AsyncRead + Unpin,
{
    let mut raw = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let head_end = loop {
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
        let n = stream.read(&mut chunk).await?;
        if n == 0 || raw.len() + n > MAX_HEAD_BYTES {
            return Ok(Err(Rejected::BadRequest));
        }
        raw.extend_from_slice(&chunk[..n]);
    };

    let head = match parse_head(&String::from_utf8_lossy(&raw[..head_end]), token) {
        Ok(head) => head,
        Err(rejected) => return Ok(Err(rejected)),
    };
    let mut body = raw.split_off(head_end + 4);
    while body.len() < head.content_length {
        let n = stream.read(&mut chunk).await?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(head.content_length);
    Ok(Ok((head, String::from_utf8_lossy(&body).trim().to_string())))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn head(extra: &str) -> String {
        format!("POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\n{extra}")
    }

    #[test]
    fn checks_the_token_before_anything_else() {
        let ok = head("authorization: BEARER tok\r\nContent-Length: 12");
        assert_eq!(parse_head(&ok, "tok"), Ok(RequestHead { method: "POST".into(), content_length: 12 }));
        assert_eq!(parse_head(&head("Authorization: Bearer tok"), "tok").unwrap().content_length, 0);

        let huge = "Content-Length: 18446744073709551615";
        for wrong in ["", "Authorization: Bearer TOK", "Authorization: Bearer to", "Authorization: tok"] {
            assert_eq!(parse_head(&head(&format!("{wrong}\r\n{huge}")), "tok"), Err(Rejected::Unauthorized));
        }
    }

    #[test]
    fn refuses_bodies_it_would_not_read() {
        let with = |length: &str| parse_head(&head(&format!("Authorization: Bearer tok\r\nContent-Length: {length}")), "tok");
        assert_eq!(with("18446744073709551615"), Err(Rejected::BodyTooLarge));
        assert_eq!(with("1048577"), Err(Rejected::BodyTooLarge));
        assert_eq!(with("1048576").unwrap().content_length, MAX_BODY_BYTES);
        assert_eq!(with("-1"), Err(Rejected::BadRequest));
        assert_eq!(with("99999999999999999999999"), Err(Rejected::BadRequest));
    }

    /// Legge una richiesta spedita a pezzi, come può arrivare dalla rete.
    async fn read(parts: &[&str]) -> Result<(RequestHead, String), Rejected> {
        use tokio::io::AsyncWriteExt;
        let (mut client, mut server) = tokio::io::duplex(64);
        let parts: Vec<String> = parts.iter().map(|part| part.to_string()).collect();
        let writer = tokio::spawn(async move {
            for part in parts {
                if client.write_all(part.as_bytes()).await.is_err() {
                    break;
                }
            }
        });
        let request = read_request(&mut server, "tok").await.unwrap();
        drop(server);
        let _ = writer.await;
        request
    }

    #[tokio::test]
    async fn reads_the_body_only_for_an_authorized_request() {
        let body = format!("{{\"method\":\"{}\"}}", "x".repeat(9000));
        let head = format!("POST /mcp HTTP/1.1\r\nAuthorization: Bearer tok\r\nContent-Length: {}\r\n", body.len());
        let (parsed, read_body) = read(&[&head, "\r", "\n", &body, "in più"]).await.unwrap();
        assert_eq!((parsed.method.as_str(), read_body), ("POST", body));

        let (parsed, read_body) = read(&["DELETE /mcp HTTP/1.1\r\nAuthorization: Bearer tok\r\n\r\n"]).await.unwrap();
        assert_eq!((parsed.method.as_str(), read_body.as_str()), ("DELETE", ""));
        // Corpo più corto del dichiarato: si usa quello arrivato
        let short = read(&["POST / HTTP/1.1\r\nAuthorization: Bearer tok\r\nContent-Length: 10\r\n\r\n{}"]).await;
        assert_eq!(short.unwrap().1, "{}");

        let huge = "POST /mcp HTTP/1.1\r\nContent-Length: 18446744073709551615\r\n\r\n";
        assert_eq!(read(&[huge]).await, Err(Rejected::Unauthorized));
        assert_eq!(read(&["GET / HTTP/1.1\r\nX: ", &"a".repeat(MAX_HEAD_BYTES)]).await, Err(Rejected::BadRequest));
        assert_eq!(read(&["POST / HTTP/1.1\r\n"]).await, Err(Rejected::BadRequest));
    }
}
