use super::*;

#[test]
fn parses_proxy_addresses() {
    let up = parse_upstream("http://DOM%5Cmario:p%40ss%3A1@proxy.local:8080/").unwrap();
    assert_eq!((up.host.as_str(), up.port), ("proxy.local", 8080));
    assert_eq!(up.credentials, Some(("DOM\\mario".into(), "p@ss:1".into())));
    assert_eq!(parse_upstream("proxy:3128").unwrap().port, 3128);
    assert_eq!(parse_upstream("http://[::1]:81").unwrap().host, "::1");
    assert!(parse_upstream("socks5://x:1").is_err() && parse_upstream("http://:80").is_err());
    assert_eq!(hide_credentials("http://a:b@p:1"), "http://***@p:1");
    assert_eq!(parse_target_url("https://a.it/x?y").unwrap(), (true, "a.it".into(), 443));
    assert_eq!(percent_decode("100%"), "100%");
}

#[test]
fn applies_bypass_rules() {
    let list = "<local>;*.azienda.it;10.*;web:8443";
    for (host, port, expected) in [
        ("intranet", 80, true),
        ("a.azienda.it", 443, true),
        ("azienda.it", 443, false),
        ("10.1.2.3", 80, true),
        ("web", 8443, true),
        ("example.com", 443, false),
    ] {
        assert_eq!(matches_bypass(list, host, port, false), expected, "{host}");
    }
    assert!(matches_bypass("web.it:8443", "web.it", 8443, false));
    assert!(!matches_bypass("web.it:8443", "web.it", 443, false));
    assert!(matches_bypass(".foo.it, bar.it", "x.bar.it", 443, true));
    assert!(matches_bypass(".foo.it", "foo.it", 443, true));
    assert!(!matches_bypass("bar.it", "foobar.it", 443, true));
    assert!(matches_bypass("*", "x", 1, false));
    assert!(wildcard_match("a*c*e", "abcde") && !wildcard_match("a*c*e", "abde"));
    assert_eq!(env_bypass(list), ".azienda.it,10.*,web:8443");
}

#[test]
fn parses_windows_proxy_server() {
    let one = Some("http://p:8080".to_string());
    assert_eq!(system::parse_proxy_server("p:8080"), (one.clone(), one.clone()));
    assert_eq!(system::parse_proxy_server("http=p:8080;ftp=f:1"), (one.clone(), one.clone()));
    assert_eq!(system::parse_proxy_server("https=s:1;http=p:8080"), (one, Some("http://s:1".into())));
    assert_eq!(system::parse_proxy_server("socks=s:1"), (None, None));
    assert_eq!(system::parse_proxy_server(""), (None, None));
}
