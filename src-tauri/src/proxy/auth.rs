//! Autenticazione verso il proxy aziendale: Negotiate/NTLM tramite SSPI di Windows, oppure Basic.

use anyhow::{anyhow, Result};
use base64::{engine::general_purpose::STANDARD, Engine};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scheme {
    Negotiate,
    Ntlm,
    Basic,
}

impl Scheme {
    pub fn name(self) -> &'static str {
        match self {
            Scheme::Negotiate => "Negotiate",
            Scheme::Ntlm => "NTLM",
            Scheme::Basic => "Basic",
        }
    }
}

/// Utente e password; `None` = accesso Windows corrente.
pub type Identity = Option<(String, String)>;

/// Metodi offerti dal proxy che si possono usare, dal più sicuro.
pub fn usable_schemes(challenges: &[&str], identity: &Identity) -> Vec<Scheme> {
    [Scheme::Negotiate, Scheme::Ntlm, Scheme::Basic]
        .into_iter()
        .filter(|scheme| *scheme != Scheme::Basic || identity.is_some())
        .filter(|scheme| cfg!(windows) || *scheme == Scheme::Basic)
        .filter(|scheme| challenge_token(challenges, *scheme).is_some())
        .collect()
}

/// Token della sfida per il metodo indicato (vuoto se il proxy annuncia solo il metodo).
pub fn challenge_token<'a>(challenges: &[&'a str], scheme: Scheme) -> Option<&'a str> {
    challenges.iter().find_map(|challenge| {
        let (name, rest) = challenge.trim().split_once(' ').unwrap_or((challenge.trim(), ""));
        name.trim_end_matches(',')
            .eq_ignore_ascii_case(scheme.name())
            .then(|| rest.trim())
    })
}

pub struct Authenticator {
    pub scheme: Scheme,
    identity: Identity,
    #[cfg(windows)]
    context: Option<sspi::Context>,
    #[cfg(windows)]
    proxy_host: String,
    /// Non c'è altro da inviare: un nuovo 407 è un rifiuto
    pub finished: bool,
}

impl Authenticator {
    pub fn new(scheme: Scheme, identity: Identity, proxy_host: &str) -> Self {
        #[cfg(not(windows))]
        let _ = proxy_host;
        Self {
            scheme,
            identity,
            #[cfg(windows)]
            context: None,
            #[cfg(windows)]
            proxy_host: proxy_host.to_string(),
            finished: false,
        }
    }

    /// Valore di `Proxy-Authorization` per il prossimo invio. Può bloccare (contatta il dominio).
    pub fn next_header(&mut self, challenge: &str) -> Result<String> {
        if self.scheme == Scheme::Basic {
            let (user, password) = self.identity.as_ref().ok_or_else(|| anyhow!("Credenziali assenti"))?;
            self.finished = true;
            return Ok(format!("Basic {}", STANDARD.encode(format!("{user}:{password}"))));
        }
        #[cfg(windows)]
        {
            let input = STANDARD
                .decode(challenge.split_whitespace().next().unwrap_or_default())
                .map_err(|_| anyhow!("Risposta di autenticazione del proxy non valida"))?;
            let context = match self.context {
                Some(ref mut context) => context,
                None => self.context.insert(sspi::Context::new(
                    self.scheme.name(),
                    &self.identity,
                    &self.proxy_host,
                )?),
            };
            let (token, finished) = context.step(&input)?;
            self.finished = finished;
            Ok(format!("{} {}", self.scheme.name(), STANDARD.encode(token)))
        }
        #[cfg(not(windows))]
        {
            let _ = challenge;
            Err(anyhow!("{} disponibile solo su Windows", self.scheme.name()))
        }
    }
}

#[cfg(windows)]
mod sspi {
    use super::Identity;
    use anyhow::{anyhow, Result};
    use windows_sys::Win32::Foundation::{SEC_E_OK, SEC_I_CONTINUE_NEEDED};
    use windows_sys::Win32::Security::Authentication::Identity::{
        AcquireCredentialsHandleW, DeleteSecurityContext, FreeContextBuffer, FreeCredentialsHandle,
        InitializeSecurityContextW, SecBuffer, SecBufferDesc, ISC_REQ_ALLOCATE_MEMORY,
        ISC_REQ_CONNECTION, SECBUFFER_TOKEN, SECBUFFER_VERSION, SECPKG_CRED_OUTBOUND,
        SECURITY_NATIVE_DREP,
    };
    use windows_sys::Win32::Security::Credentials::SecHandle;
    use windows_sys::Win32::System::Rpc::{SEC_WINNT_AUTH_IDENTITY_UNICODE, SEC_WINNT_AUTH_IDENTITY_W};
    use zeroize::Zeroizing;

    pub struct Context {
        credentials: SecHandle,
        context: Option<SecHandle>,
        /// Nome del servizio per Kerberos (`HTTP/proxy`)
        target: Vec<u16>,
    }

    impl Context {
        pub fn new(package: &str, identity: &Identity, proxy_host: &str) -> Result<Self> {
            let package: Vec<u16> = package.encode_utf16().chain([0]).collect();
            // `DOMINIO\utente`; con `utente@dominio` il dominio resta nel nome
            let (domain, user, password) = match identity {
                Some((user, password)) => {
                    let (domain, name) = user.split_once('\\').unwrap_or(("", user));
                    (domain, name, password.as_str())
                }
                None => ("", "", ""),
            };
            let mut domain: Vec<u16> = domain.encode_utf16().collect();
            let mut user: Vec<u16> = user.encode_utf16().collect();
            let mut password: Zeroizing<Vec<u16>> = Zeroizing::new(password.encode_utf16().collect());
            let auth = SEC_WINNT_AUTH_IDENTITY_W {
                User: user.as_mut_ptr(),
                UserLength: user.len() as u32,
                Domain: domain.as_mut_ptr(),
                DomainLength: domain.len() as u32,
                Password: password.as_mut_ptr(),
                PasswordLength: password.len() as u32,
                Flags: SEC_WINNT_AUTH_IDENTITY_UNICODE,
            };
            let auth_ptr = if identity.is_some() {
                std::ptr::from_ref(&auth).cast()
            } else {
                std::ptr::null()
            };
            let mut credentials = SecHandle { dwLower: 0, dwUpper: 0 };
            let mut expiry = 0i64;
            let status = unsafe {
                AcquireCredentialsHandleW(
                    std::ptr::null(),
                    package.as_ptr(),
                    SECPKG_CRED_OUTBOUND,
                    std::ptr::null(),
                    auth_ptr,
                    None,
                    std::ptr::null(),
                    &mut credentials,
                    &mut expiry,
                )
            };
            if status != SEC_E_OK {
                return Err(anyhow!("Accesso Windows non disponibile (0x{:08X})", status as u32));
            }
            let target = format!("HTTP/{proxy_host}").encode_utf16().chain([0]).collect();
            Ok(Self { credentials, context: None, target })
        }

        /// Restituisce il token da inviare e se lo scambio è concluso dal nostro lato.
        pub fn step(&mut self, input: &[u8]) -> Result<(Vec<u8>, bool)> {
            let mut in_buffer = SecBuffer {
                cbBuffer: input.len() as u32,
                BufferType: SECBUFFER_TOKEN,
                pvBuffer: input.as_ptr().cast_mut().cast(),
            };
            let in_desc =
                SecBufferDesc { ulVersion: SECBUFFER_VERSION, cBuffers: 1, pBuffers: &mut in_buffer };
            let mut out_buffer =
                SecBuffer { cbBuffer: 0, BufferType: SECBUFFER_TOKEN, pvBuffer: std::ptr::null_mut() };
            let mut out_desc =
                SecBufferDesc { ulVersion: SECBUFFER_VERSION, cBuffers: 1, pBuffers: &mut out_buffer };
            let mut next = SecHandle { dwLower: 0, dwUpper: 0 };
            let (mut attributes, mut expiry) = (0u32, 0i64);
            let current = self.context.as_ref().map_or(std::ptr::null(), std::ptr::from_ref);
            let status = unsafe {
                InitializeSecurityContextW(
                    &self.credentials,
                    current,
                    self.target.as_ptr(),
                    ISC_REQ_ALLOCATE_MEMORY | ISC_REQ_CONNECTION,
                    0,
                    SECURITY_NATIVE_DREP,
                    if current.is_null() { std::ptr::null() } else { &in_desc },
                    0,
                    &mut next,
                    &mut out_desc,
                    &mut attributes,
                    &mut expiry,
                )
            };
            let token = if out_buffer.pvBuffer.is_null() {
                Vec::new()
            } else {
                unsafe {
                    let bytes = std::slice::from_raw_parts(
                        out_buffer.pvBuffer.cast::<u8>(),
                        out_buffer.cbBuffer as usize,
                    )
                    .to_vec();
                    FreeContextBuffer(out_buffer.pvBuffer);
                    bytes
                }
            };
            if status != SEC_E_OK && status != SEC_I_CONTINUE_NEEDED {
                return Err(anyhow!("Autenticazione Windows non riuscita (0x{:08X})", status as u32));
            }
            self.context = Some(next);
            Ok((token, status == SEC_E_OK))
        }
    }

    impl Drop for Context {
        fn drop(&mut self) {
            unsafe {
                if let Some(ref context) = self.context {
                    DeleteSecurityContext(context);
                }
                FreeCredentialsHandle(&self.credentials);
            }
        }
    }
}
