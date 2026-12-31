# Import browser profiles in bulk

[中文](profile-import_zh.md) · [Quick start](quickstart.md)

In the desktop profile list, open the arrow beside **New Profile** and choose **Import profiles**. Cabin creates new profiles locally and keeps existing profiles unchanged. You can bring over names, groups, tags and notes, then assign proxies already configured on this computer.

## Try two rows

Choose **CSV template** or save the following as a UTF-8 file named `profiles.csv`.

```csv
name,groupName,tags,notes,proxyName
North Studio,Studio,QA|Review,Weekly reports,
West Studio,Studio,QA,,West Proxy
```

1. Click **Choose file** and check the preview. The first row can use the global default network. The second requires a local proxy. If exactly one available proxy is named `West Proxy`, Cabin preselects it.
2. Check the network for each profile. Assign missing proxies individually or with **Batch proxy**, or leave these rows unchecked for now. Assigning a missing proxy automatically checks that row.
3. Click **Import selected**. Review the number created and any skipped rows. The preview expires after 10 minutes. Choose the file again if it expires. After an interruption, check the profile list before previewing the remaining records.

## Files and fields

Use UTF-8 `.csv`, `.tsv` or `.json` files. A UTF-8 BOM is accepted. Each file can contain up to **4 MiB and 500 data records**.

| Template field | Other recognized headers | Rules |
| --- | --- | --- |
| `name` | `profile_name`, 环境名称, 窗口名称 | Required, up to 60 characters |
| `groupName` | `group_name`, 分组, 分组名称 | Up to 60 characters. The default group is `导入环境` |
| `tags` | `labels`, 标签 | Separate tags with vertical bars or use a JSON array of strings. Case-insensitive deduplication, up to 24 characters per tag and 12 tags per profile |
| `notes` | `remark`, 备注 | Up to 1,500 characters, including line breaks |
| `proxyName` | `proxy_name`, 代理名称 | Optional local proxy name, up to 80 characters. Leave server addresses and credentials out of this field |

- CSV and TSV use a header row. Cabin accepts comma, tab and semicolon delimiters. Enclose fields containing delimiters or line breaks in double quotes. Double any quotation marks inside quoted fields. Blank records are skipped. Data numbering starts at 2. A multiline note still counts as one record.
- JSON accepts an object, an array of objects, or common containers such as `profiles`, `data.list` and `data.rows`. Numbering starts at 1. Use only one header for each field. For example, using both `name` and `profile_name` would be ambiguous.
- Name matching strips control characters, normalizes compatibility forms such as full-width letters, collapses whitespace and ignores case. The first valid occurrence wins. A name already in Cabin is skipped even when the group differs.
- Use these fields for non-sensitive descriptions only. Cabin drops cookie, login, key, website, fingerprint and proxy connection fields. Obvious links, credentials and spreadsheet formulas in metadata can cause an **Invalid field** warning. Review any free text before exporting, as automatic checks cannot detect every secret.

## Proxy selection

Leave `proxyName` empty in an ordinary template to allow **Global default** when there is no other proxy requirement. If a profile needs a particular proxy, enter the local proxy name or assign it in the preview.

Only a dedicated proxy name field can produce an automatic match. The name must exactly match a unique, available local node. Review the assignment if multiple nodes have that name, the file contains a server address, the proxy configuration is unclear or a recognized vendor record does not explicitly state that it uses no proxy. Built-in direct connections and missing or pending subscription nodes cannot satisfy a proxy requirement. Conflicting server or port settings take precedence over a no-proxy flag.

## Compatibility with vendor exports

| Source | Verified in the published field reference | Check in the preview |
| --- | --- | --- |
| [AdsPower Query Profile V2](https://localapi-doc-en.adspower.com/docs/Query-Profile-V2) | `data.list`, `name`, `group_name`, `remark`, `profile_no` and `user_proxy_config.proxy_soft`. The value `no_proxy` indicates no proxy | Column names, tags and proxy labels in the specific desktop export |
| [BitBrowser profile fields](https://doc.bitbrowser.net/api-docs/browser-profiles) and [request examples](https://doc.bitbrowser.net/api-docs/example-of-interface-request-parameters) | `name`, `remark`, `proxyMethod` and `proxyType`. Cabin recognizes `noproxy` in `proxyType`. The method alone does not establish the network mode | Container structure, `groupName`, tags and localized headers. An ID alone cannot recover the group name |

These checks used public API references and synthetic samples. Desktop exports may vary by version, language and selected columns. If the detected source, names or network choices look wrong, cancel and convert the file to the template before importing. Save Excel workbooks as UTF-8 CSV first.
