# Install the lot lookup component

This optional package adds one read-only ObjectScript lookup to Supply Chain Orchestrator Community Edition 2026.1-1.7.3. You need access to the SC namespace, its inventory tables, and an administrator to set up IPM. For the expected result below, first load the official CrunchCo holiday contest inventory. The full Chronos dashboard has a separate Docker installation.

1. If your SCO instance has no IPM, obtain the official version 0.10.11 installer XML from [InterSystems Package Manager releases](https://github.com/intersystems/ipm/releases). Verify SHA-256 `9dcb6a893183e70ad4d128921ef356adece9994c0773bef595de541e7e9599a4`. Copy the verified XML inside the SCO container as `/tmp/chronos-ipm-official-0.10.11.xml`. In an administrator IRIS terminal in `%SYS`, run:

   ```objectscript
   set sc=$system.OBJ.Load("/tmp/chronos-ipm-official-0.10.11.xml","c")
   write $system.Status.GetErrorText(sc),!
   ```

   Continue only if the return status is successful. Enable IPM in SC if needed:

   ```objectscript
   zpm "enable -map -namespaces SC"
   ```

2. Before downloading the component, confirm that IRIS verifies the community registry certificate using a trusted CA and verifies the server name. On the fresh official SCO Linux image, the CA bundle was at `/etc/ssl/certs/ca-certificates.crt`. The following provisions the client profile only when it is absent. Use the existing administrator-managed profile if equivalent. Run in `%SYS`:

   ```objectscript
   set n="pm.community.intersystems.com",p("VerifyPeer")=1,p("CAFile")="/etc/ssl/certs/ca-certificates.crt",p("Enabled")=1
   if '##class(Security.SSLConfigs).Exists(n) { set sc=##class(Security.SSLConfigs).Create(n,.p) write $system.Status.GetErrorText(sc),! }
   set sc=##class(Security.SSLConfigs).Get(n,.p)
   write $get(p("VerifyPeer")),!,$get(p("CAFile")),!,##class(%Net.HttpRequest).%New().SSLCheckServerIdentity,!
   ```

   On the tested image, the three values were `1`, the CA path above, and `1`. If verification is not configured, ask the instance administrator to correct it before proceeding.

3. Switch to SC and inspect its repository list:

   ```objectscript
   zn "SC"
   zpm "repo -list"
   ```

   A newly mapped SC namespace can have no repositories. **If the list is empty**, add the official community registry in SC, then verify the source is enabled and available. No registry login is needed.

   ```objectscript
   zpm "repo -r -n Community -url https://pm.community.intersystems.com/ -publish 0"
   zpm "repo -list"
   ```

4. Install the specific release, verify it in the module list and run the first lookup in SC:

   ```objectscript
   zpm "install chronos-sco-lot-lookup 0.1.0"
   zpm "list"
   write ##class(Chronos.SCO.Toolkit.LotLookup).Next("PART004","LOC-WARE-001","2026-12-11").%ToJSON(),!
   ```

   With the official snapshot, the lookup returns `{"lot":{"id":"7c6c1fec-05e8-4c04-864c-c1be8d6d942e","quantity":93}}`. The fixed date makes the 21-day shelf-life test reproducible. If no eligible inventory exists, the expected response is `{"lot":null}`.
