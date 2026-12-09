# Find people and browse role holders

Opening Roles should be quick even when the directory contains thousands of members. The current superadmin view builds seven forms per member. At 1,272 members that means 8,904 forms before anyone has chosen a person to edit. The original symptom was slow navigation both into and within the page.

## Agreed interaction

- **Find a person** opens by default. Show an empty search field and any pending role requests. Leave the member list empty until the user types. Search by name, nickname or email. Each result shows a name and email so people with similar names can be distinguished.
- **Browse by role** is visible alongside person search. Choose one of the seven existing roles to see who holds it. Every holder must be reachable, including those beyond the first page. Show an explicit empty state for a role with no holders.
- **Open a member** from either list. Show their name and email followed by a vertical list of roles with the existing descriptions and immediate switches. Keep the person open after a change, display the saved state, and provide a way back to the originating search or role and page. Returning to a role list after a revocation shows its current holders.
- **Pending requests** appear below the finder when present. Keep the current requester identity, role, date and Approve/Deny actions readable at phone width. Decisions continue to use the existing request workflow.

## Approaches considered

The chosen design gives person search priority, with role browsing on demand. A second design would show seven role counts on arrival and let people drill into each count. The user chose the first because finding one person is the usual job and listing everyone with a role is occasional. The clickable mockup validated the trip from search to editing a person and back to a role list.

## Implementation decisions

These are proposed defaults for production. The mockup used six fictional people and simulated edits locally.

- Use the existing Next.js route, server actions and role permissions. The URL carries the search or selected role, result page and optional member. Existing links of the form `/roles?q=…` continue to work. A role manager can use this page without access to the full Members editor.
- Use a 250 ms typing delay and return at most 25 members per page. Offer Previous and Next when applicable. Keep stable ordering and treat typed characters literally. Fetch one extra row to establish whether another page exists. Opening the page or clearing search makes zero directory queries. Loading one member fetches only their identity and roles.
- Show immediate route-loading feedback and distinguish pending results from a completed empty search. Keep the input usable while results update. Use a single column on a phone. Keep mutation controls off list rows and preserve the existing server-side checks, audit entries, and member-profile role editing.
- Verify the empty landing view, a paginated role, and a single member at the original 1,272-member scale. Record click-to-heading, click-to-usable-search and interaction responsiveness under matched conditions. The structural acceptance limits are zero member-edit controls on the landing/list views, at most 25 result rows, and seven role switches on one member.

Bulk role changes, a counts dashboard, new roles and changes to the broader Members directory are outside this design.
