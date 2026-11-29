output "deploy_role_arn" {
  description = "Set as the repository variable AWS_DEPLOY_ROLE_ARN."
  value       = aws_iam_role.deploy.arn
}

output "boundary_policy_arn" {
  value = aws_iam_policy.boundary.arn
}

output "fly_user" {
  description = "Make its access key by hand, straight into Fly's secrets: see docs/fly.md."
  value       = one(aws_iam_user.fly[*].name)
}
