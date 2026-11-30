"""Transport requirements stay outside model-controlled conversation text."""
def configure_tls_transport(endpoint,pj):
    tls=pj.TransportConfig()
    tls.tlsConfig.verifyServer=True
    tls.tlsConfig.CaListFile='/etc/ssl/certs/ca-certificates.crt'
    tls.tlsConfig.method=pj.PJSIP_TLSV1_2_METHOD
    endpoint.transportCreate(pj.PJSIP_TRANSPORT_TLS,tls)
def require_secure_media(account,pj):
    account.mediaConfig.srtpUse=pj.PJMEDIA_SRTP_MANDATORY
    account.mediaConfig.srtpSecureSignaling=1
