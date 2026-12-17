permit(
    principal,
    action == Action::"HOLD",
    resource
) when {
    context.survival_probability >= 55
};

permit(
    principal,
    action == Action::"SPRINT",
    resource
) when {
    principal.mobility == "standard" &&
    context.effective_buffer_mins >= 12 &&
    context.junction_visibility_m >= 100
};

forbid(
    principal,
    action == Action::"SPRINT",
    resource
) when {
    principal.mobility != "standard" ||
    context.effective_buffer_mins < 12 ||
    context.junction_visibility_m < 100
};

permit(
    principal,
    action == Action::"UPSTREAM_BAILOUT",
    resource
) when {
    context.survival_probability < 55
};
