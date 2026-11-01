ALTER TABLE sv_org_invitations DROP CONSTRAINT sv_org_invitations_organization_id_email_key;
CREATE UNIQUE INDEX sv_org_invitations_scope_email_assignment
  ON sv_org_invitations(organization_id,email,coalesce(assignment_id,''));
